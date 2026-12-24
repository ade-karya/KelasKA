/**
 * The media lane's pure parts: which media an outline asks for and in what
 * order, how a failure is remembered (the code and message the browser's
 * route answers with), the states a snapshot reports, the retry command, and
 * the production wiring of the image and video steps.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateImageStep: vi.fn(),
  generateVideoStep: vi.fn(),
  resolveMediaSlot: vi.fn(),
  storeGeneratedAsset: vi.fn(),
  commitGenerationRunIn: vi.fn(),
}));

const persistence = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/lib/persistence/server-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/persistence/server-provider')>()),
  getServerPersistenceProvider: async () => ({
    assetStore: { resolve: persistence.resolve },
  }),
}));

vi.mock('@/lib/server/model-config/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/model-config/media')>()),
  resolveMediaSlot: mocks.resolveMediaSlot,
}));
vi.mock('@/lib/server/model-config/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/model-config/runtime')>()),
  backgroundWorkspaceId: async (ownerId: string) => ownerId,
}));
vi.mock('@/lib/server/store-generated-asset', () => ({
  storeGeneratedAsset: mocks.storeGeneratedAsset,
}));
vi.mock('@/lib/server/generation/run/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/generation/run/store')>()),
  commitGenerationRunIn: mocks.commitGenerationRunIn,
}));

vi.mock('@/lib/server/generation/steps/image', () => ({
  generateImageStep: mocks.generateImageStep,
}));
vi.mock('@/lib/server/generation/steps/video', () => ({
  generateVideoStep: mocks.generateVideoStep,
}));

import { StepRefusal } from '@/lib/server/generation/steps/context';
import { parseRetry } from '@/lib/server/generation/run/input';
import { mediaFailure, runMediaLane, runMediaStates } from '@/lib/server/generation/run/media';
import { GenerationRunLeaseLostError } from '@/lib/server/generation/run/store';
import { InvalidOwnerCredentialError } from '@/lib/server/identity/resolve';
import { SlotDisabledError, SlotUnassignedError } from '@/lib/server/model-config/runtime';
import { WorkspaceEndpointError } from '@/lib/server/model-config/media';
import { mediaItemsOf } from '@/lib/server/generation/run/plan';
import { defaultRunStepServices } from '@/lib/server/generation/run/services';
import type { MediaConnection } from '@/lib/server/model-config/media';
import type { SceneOutline } from '@/lib/types/generation';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;
const connection = { providerId: 'seedream', origin: 'configuration' } as MediaConnection;

describe('the media lane', () => {
  it('takes the media in outline order, each placeholder once', () => {
    const outlines = [
      {
        id: 'o1',
        mediaGenerations: [
          { type: 'video', prompt: 'v', elementId: 'gen_vid_1' },
          { type: 'image', prompt: 'i', elementId: 'gen_img_1' },
        ],
      },
      { id: 'o2' },
      { id: 'o3', mediaGenerations: [{ type: 'image', prompt: 'again', elementId: 'gen_img_1' }] },
      { id: 'o4', mediaGenerations: [{ type: 'image', prompt: 'j', elementId: 'gen_img_2' }] },
    ] as SceneOutline[];
    expect(mediaItemsOf(outlines).map((item) => [item.request.elementId, item.sceneIndex])).toEqual(
      [
        ['gen_vid_1', 0],
        ['gen_img_1', 0],
        ['gen_img_2', 3],
      ],
    );
  });

  it("remembers a failure by the route's code and fixed message, not the provider's text", () => {
    expect(mediaFailure(new Error('HTTP 500 {"secret":"detail"}'), 'image')).toEqual({
      message: 'Image generation failed',
    });
    expect(mediaFailure(new Error('OutputImageSensitiveContentDetected'), 'image')).toEqual({
      message: 'The image provider rejected this prompt under its content safety policy',
      errorCode: 'CONTENT_SENSITIVE',
    });
    expect(mediaFailure(new StepRefusal('missing-api-key', 'No API key'), 'video')).toEqual({
      message: 'No API key',
      errorCode: 'MISSING_API_KEY',
    });
    expect(
      mediaFailure(new StepRefusal('task-connection-changed', 'Slot changed'), 'video'),
    ).toEqual({ message: 'Slot changed', errorCode: 'TASK_CONNECTION_CHANGED' });
    // Only this media item fails; the message lists the supported values.
    expect(
      mediaFailure(new StepRefusal('invalid-options', 'Unsupported video options: …'), 'video'),
    ).toEqual({ message: 'Unsupported video options: …', errorCode: 'INVALID_REQUEST' });
    const timeout = Object.assign(new Error('media:gen_vid_1 did not finish within 300 s'), {
      name: 'StepTimeoutError',
    });
    expect(mediaFailure(timeout, 'video')).toEqual({ message: timeout.message });
  });

  it('reports the states a client renders, with the Retry rule of the browser', () => {
    expect(
      runMediaStates(
        new Map([
          ['a', { mediaType: 'image', status: 'queued' }],
          ['b', { mediaType: 'video', status: 'submitted', task: {} as never }],
          ['c', { mediaType: 'image', status: 'stored', assetId: 'ast_c' }],
          ['g', { mediaType: 'image', status: 'generating' }],
          ['s', { mediaType: 'video', status: 'skipped' }],
          ['d', { mediaType: 'video', status: 'done', assetId: 'ast_d', posterAssetId: 'ast_p' }],
          [
            'e',
            { mediaType: 'image', status: 'failed', message: 'x', errorCode: 'CONTENT_SENSITIVE' },
          ],
          ['f', { mediaType: 'image', status: 'failed', message: 'y' }],
        ]),
      ),
    ).toEqual({
      a: { mediaType: 'image', status: 'pending' },
      b: { mediaType: 'video', status: 'generating' },
      // Stored bytes are done once the course names them.
      c: { mediaType: 'image', status: 'generating' },
      g: { mediaType: 'image', status: 'generating' },
      s: { mediaType: 'video', status: 'disabled' },
      d: { mediaType: 'video', status: 'done', assetId: 'ast_d', posterAssetId: 'ast_p' },
      e: {
        mediaType: 'image',
        status: 'failed',
        message: 'x',
        errorCode: 'CONTENT_SENSITIVE',
        retryable: false,
      },
      f: { mediaType: 'image', status: 'failed', message: 'y', retryable: true },
    });
  });

  it('parses a retry with or without a media element', () => {
    expect(parseRetry({ commandId: 'c1' })).toEqual({ ok: true, value: { commandId: 'c1' } });
    expect(parseRetry({ commandId: 'c1', media: { elementId: 'gen_img_1' } })).toEqual({
      ok: true,
      value: { commandId: 'c1', media: { elementId: 'gen_img_1' } },
    });
    for (const media of [
      null,
      {},
      { elementId: '' },
      { elementId: 'x'.repeat(129) },
      'gen_img_1',
    ]) {
      expect(parseRetry({ commandId: 'c1', media })).toMatchObject({ ok: false });
    }
    expect(parseRetry({ media: { elementId: 'gen_img_1' } })).toMatchObject({ ok: false });
  });
});

describe('media step services', () => {
  beforeEach(() => {
    mocks.generateImageStep.mockReset();
    mocks.generateVideoStep.mockReset();
  });

  it('asks the image step what the browser asks the image route, and takes inline bytes', async () => {
    mocks.generateImageStep.mockResolvedValue({
      base64: Buffer.from([1, 2, 3]).toString('base64'),
      mimeType: 'image/webp',
      width: 1,
      height: 1,
    });
    const result = await defaultRunStepServices.generateImage(
      'user:a',
      {
        request: {
          type: 'image',
          prompt: 'A leaf',
          elementId: 'gen_img_1',
          aspectRatio: '4:3',
          style: 'watercolor',
        },
        stageId: 'stage-1',
        connection,
      },
      { log },
    );
    expect(mocks.generateImageStep).toHaveBeenCalledWith(
      {
        options: { prompt: 'A leaf', aspectRatio: '4:3', style: 'watercolor', stageId: 'stage-1' },
        connection,
      },
      { log },
    );
    expect(result).toEqual({ bytes: Buffer.from([1, 2, 3]), mimeType: 'image/webp' });
  });

  it('hands the video step the task to resume and the submission callback', async () => {
    mocks.generateVideoStep.mockResolvedValue({
      url: `data:video/mp4;base64,${Buffer.from([9, 9]).toString('base64')}`,
      width: 1,
      height: 1,
      duration: 5,
    });
    const onProviderTask = vi.fn();
    const resume = { taskId: 't', providerId: 'seedance', model: 'm', endpoint: 'https://e' };
    const result = await defaultRunStepServices.generateVideo(
      'user:a',
      {
        request: { type: 'video', prompt: 'Sun', elementId: 'gen_vid_1', aspectRatio: '16:9' },
        connection,
        resume,
        onProviderTask,
      },
      { log },
    );
    expect(mocks.generateVideoStep).toHaveBeenCalledWith(
      {
        options: { prompt: 'Sun', aspectRatio: '16:9' },
        fromOutline: true,
        connection,
        onProviderTask,
        resume,
      },
      { log },
    );
    expect(result).toEqual({ video: { bytes: Buffer.from([9, 9]), mimeType: 'video/mp4' } });
  });

  it.each([
    ['no aspect ratio', undefined],
    ['an aspect ratio', '4:3'],
  ] as const)(
    'lets the video step resolve the default when the outline names %s',
    async (_case, aspectRatio) => {
      mocks.generateVideoStep.mockResolvedValue({
        url: `data:video/mp4;base64,${Buffer.from([9]).toString('base64')}`,
        width: 1,
        height: 1,
        duration: 5,
      });
      await defaultRunStepServices.generateVideo(
        'user:a',
        {
          request: {
            type: 'video',
            prompt: 'Sun',
            elementId: 'gen_vid_1',
            ...(aspectRatio ? { aspectRatio } : {}),
          },
          connection,
          onProviderTask: vi.fn(),
        },
        { log },
      );
      expect(mocks.generateVideoStep.mock.calls[0]![0]).toMatchObject({
        fromOutline: true,
        options: { prompt: 'Sun', aspectRatio },
      });
    },
  );
});

describe('the media slots of a run', () => {
  beforeEach(() => {
    mocks.resolveMediaSlot.mockReset();
  });

  it('answers each kind as the generation routes answer its resolution', async () => {
    const refusals: Record<string, unknown> = {
      off: new SlotDisabledError('image'),
      unassigned: new SlotUnassignedError('image'),
      endpoint: new WorkspaceEndpointError('The endpoint is not allowed'),
      credential: new InvalidOwnerCredentialError(),
    };
    for (const [name, error] of Object.entries(refusals)) {
      mocks.resolveMediaSlot.mockImplementation(async (kind: string) => {
        if (kind === 'image') throw error;
        return connection;
      });
      const slots = await defaultRunStepServices.mediaConnections('user:a');
      expect(slots.video).toEqual({ status: 'ready', connection });
      expect([name, slots.image]).toEqual([
        name,
        {
          off: { status: 'off' },
          unassigned: { status: 'off' },
          endpoint: {
            status: 'refused',
            message: 'The endpoint is not allowed',
            errorCode: 'INVALID_URL',
          },
          credential: {
            status: 'refused',
            message: 'invalid owner credential',
            errorCode: 'INVALID_CREDENTIAL',
          },
        }[name],
      ]);
    }
  });

  it('lets any other failure through: a fault of the pass, not an answer', async () => {
    mocks.resolveMediaSlot.mockImplementation(async () => {
      throw new Error('config unreadable');
    });
    await expect(defaultRunStepServices.mediaConnections('user:a')).rejects.toThrow(
      'config unreadable',
    );
  });
});

describe('image-to-video source still', () => {
  const hfVideo = { providerId: 'huggingface-video', origin: 'configuration' } as MediaConnection;
  const hfImage = { providerId: 'huggingface-image', origin: 'configuration' } as MediaConnection;

  function i2vLaneContext(
    request: Record<string, unknown>,
    imageSlot: { status: 'ready' } | { status: 'off' },
    scenes: unknown = [],
  ) {
    const steps = new Map<string, unknown>([
      ['media:gen_vid_1', { mediaType: 'video', status: 'queued' }],
    ]);
    const services = {
      ...defaultRunStepServices,
      mediaConnections: async () => ({
        image:
          imageSlot.status === 'ready'
            ? { status: 'ready' as const, connection: hfImage }
            : { status: 'off' as const },
        video: { status: 'ready' as const, connection: hfVideo },
      }),
    };
    const ctx = {
      runId: 'run-i2v',
      lease: { runId: 'run-i2v', workerId: 'w', generation: 1 },
      signal: new AbortController().signal,
      services,
      owner: () => 'user:a',
      refreshOwner: async () => undefined,
      stageId: 'stage-1',
      courseScenes: async () => scenes,
      outline: { outlines: [], languageDirective: '', taskEngineMode: false },
      items: [
        {
          request: {
            type: 'video' as const,
            prompt: 'a cat surfing',
            elementId: 'gen_vid_1',
            ...request,
          },
          sceneIndex: 0,
        },
      ],
      steps,
      commit: async (change: { step?: { id: string; output: unknown } }) => {
        if (change.step) steps.set(change.step.id, change.step.output);
      },
      place: vi.fn(async () => true),
      stopping: () => false,
    };
    return { steps, services, ctx };
  }

  beforeEach(() => {
    persistence.resolve.mockReset();
    mocks.generateImageStep.mockReset().mockResolvedValue({
      base64: Buffer.from([1, 2, 3]).toString('base64'),
      mimeType: 'image/png',
      width: 1,
      height: 1,
    });
    mocks.generateVideoStep.mockReset().mockResolvedValue({
      url: `data:video/mp4;base64,${Buffer.from([9, 9]).toString('base64')}`,
      width: 1,
      height: 1,
      duration: 3.5,
    });
    mocks.storeGeneratedAsset
      .mockReset()
      .mockImplementation(
        async (input: { afterPut?: (tx: unknown, id: string) => Promise<void> }) => {
          await input.afterPut?.({}, 'ast_v');
          return { status: 'stored', assetId: 'ast_v' };
        },
      );
  });

  it('generates the source still first when the request carries none', async () => {
    const { ctx, steps } = i2vLaneContext({}, { status: 'ready' });
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).toHaveBeenCalledTimes(1);
    expect(mocks.generateImageStep).toHaveBeenCalledWith(
      {
        options: expect.objectContaining({ prompt: 'a cat surfing' }),
        connection: hfImage,
      },
      expect.anything(),
    );
    expect(mocks.generateVideoStep).toHaveBeenCalledTimes(1);
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toMatch(/^data:image\/png;base64,/);
    expect(steps.get('media:gen_vid_1')).toEqual({
      mediaType: 'video',
      status: 'stored',
      assetId: 'ast_v',
    });
  });

  it('forwards a request source image without generating a still', async () => {
    const { ctx } = i2vLaneContext(
      { sourceImageUrl: 'https://example.com/still.jpg' },
      { status: 'ready' },
    );
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    expect(mocks.generateVideoStep).toHaveBeenCalledTimes(1);
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toBe('https://example.com/still.jpg');
  });

  it('fails loud when the image slot is off', async () => {
    const { ctx, steps } = i2vLaneContext({}, { status: 'off' });
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    expect(mocks.generateVideoStep).not.toHaveBeenCalled();
    expect(steps.get('media:gen_vid_1')).toEqual({
      mediaType: 'video',
      status: 'failed',
      message: expect.stringContaining('turned off'),
    });
  });

  it("reuses the committed image on the video's slide instead of generating a still", async () => {
    const scenes = [
      {
        id: 'scene_1',
        content: {
          canvas: {
            elements: [
              { id: 'img_1', type: 'image', src: 'https://cdn.example/a.jpg' },
              { id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' },
            ],
          },
        },
      },
    ];
    const { ctx, steps } = i2vLaneContext({}, { status: 'ready' }, scenes);
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    expect(mocks.generateVideoStep).toHaveBeenCalledTimes(1);
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toBe('https://cdn.example/a.jpg');
    expect(steps.get('media:gen_vid_1')).toEqual({
      mediaType: 'video',
      status: 'stored',
      assetId: 'ast_v',
    });
  });

  it('reuses a committed image even when the image slot is off', async () => {
    // The committed image needs no fresh generation, so a turned-off image
    // slot must not fail the video.
    const scenes = [
      {
        id: 'scene_1',
        content: {
          canvas: {
            elements: [
              { id: 'img_1', type: 'image', src: 'https://cdn.example/a.jpg' },
              { id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' },
            ],
          },
        },
      },
    ];
    const { ctx } = i2vLaneContext({}, { status: 'off' }, scenes);
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    expect(mocks.generateVideoStep).toHaveBeenCalledTimes(1);
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toBe('https://cdn.example/a.jpg');
  });

  it("falls back to another slide's committed image before generating", async () => {
    const scenes = [
      {
        id: 'scene_video',
        content: {
          canvas: { elements: [{ id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' }] },
        },
      },
      {
        id: 'scene_image',
        content: {
          canvas: {
            elements: [{ id: 'img_class', type: 'image', src: 'https://cdn.example/class.jpg' }],
          },
        },
      },
    ];
    const { ctx } = i2vLaneContext({}, { status: 'ready' }, scenes);
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toBe('https://cdn.example/class.jpg');
  });

  it('falls back to generating the still when the course holds only placeholders', async () => {
    const scenes = [
      {
        id: 'scene_1',
        content: {
          canvas: {
            elements: [
              { id: 'img_pending', type: 'image', src: 'gen_img_pending' },
              { id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' },
            ],
          },
        },
      },
    ];
    const { ctx } = i2vLaneContext({}, { status: 'ready' }, scenes);
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).toHaveBeenCalledTimes(1);
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('never asks the pool about a reference it cannot hold', async () => {
    const scenes = [
      {
        id: 'scene_1',
        content: {
          canvas: {
            elements: [
              { id: 'img_import', type: 'image', src: 'V1StGXR8_Z5jdHi6B-myT' },
              { id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' },
            ],
          },
        },
      },
    ];
    const { ctx } = i2vLaneContext({}, { status: 'ready' }, scenes);
    await runMediaLane(ctx as never);
    // An id an import minted is not the pool's: the guard keeps the asset
    // store out of it, and the still is generated fresh instead.
    expect(persistence.resolve).not.toHaveBeenCalled();
    expect(mocks.generateImageStep).toHaveBeenCalledTimes(1);
  });

  it('inlines a committed pool image as a data URL without generating a still', async () => {
    persistence.resolve.mockResolvedValue({
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'image/png',
      revision: 1,
    });
    const scenes = [
      {
        id: 'scene_1',
        content: {
          canvas: {
            elements: [
              { id: 'img_asset', type: 'image', src: 'ast_classimage1' },
              { id: 'video_1', type: 'video', mediaRef: 'gen_vid_1' },
            ],
          },
        },
      },
    ];
    const { ctx } = i2vLaneContext({}, { status: 'ready' }, scenes);
    await runMediaLane(ctx as never);
    expect(mocks.generateImageStep).not.toHaveBeenCalled();
    const options = mocks.generateVideoStep.mock.calls[0]![0].options as {
      sourceImageUrl?: string;
    };
    expect(options.sourceImageUrl).toBe(
      `data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
    );
    expect(persistence.resolve).toHaveBeenCalledWith(expect.anything(), 'ast_classimage1');
  });
});
describe('recording a submitted video task', () => {
  const TASK = { taskId: 't1', providerId: 'seedance', model: 'm', endpoint: 'https://e' };

  function laneContext(commit: (change: unknown) => Promise<void>) {
    const steps = new Map<string, unknown>([
      ['media:gen_vid_1', { mediaType: 'video', status: 'queued' }],
    ]);
    const services = {
      ...defaultRunStepServices,
      mediaConnections: async () => ({
        image: { status: 'off' as const },
        video: { status: 'ready' as const, connection },
      }),
      generateVideo: vi.fn(
        async (_owner: string, input: { onProviderTask: (task: typeof TASK) => Promise<void> }) => {
          await input.onProviderTask(TASK);
          return { video: { bytes: new Uint8Array([1]), mimeType: 'video/mp4' } };
        },
      ),
      sleep: vi.fn(async () => undefined),
      releaseAssets: vi.fn(async () => undefined),
    };
    return {
      steps,
      services,
      ctx: {
        runId: 'run-x',
        lease: { runId: 'run-x', workerId: 'w', generation: 1 },
        signal: new AbortController().signal,
        services,
        owner: () => 'user:a',
        refreshOwner: async () => undefined,
        stageId: 'stage-1',
        outline: { outlines: [], languageDirective: '', taskEngineMode: false },
        items: [
          {
            request: { type: 'video' as const, prompt: 'p', elementId: 'gen_vid_1' },
            sceneIndex: 0,
          },
        ],
        steps,
        commit: async (change: { step?: { id: string; output: unknown } }) => {
          await commit(change);
          if (change.step) steps.set(change.step.id, change.step.output);
        },
        place: vi.fn(async () => true),
        stopping: () => false,
      },
    };
  }

  beforeEach(() => {
    mocks.storeGeneratedAsset
      .mockReset()
      .mockImplementation(
        async (input: { afterPut?: (tx: unknown, id: string) => Promise<void> }) => {
          await input.afterPut?.({}, 'ast_v');
          return { status: 'stored', assetId: 'ast_v' };
        },
      );
  });

  it('writes the task record again in place when the write fails for a passing reason', async () => {
    let failures = 1;
    const { ctx, services, steps } = laneContext(async (change) => {
      const output = (change as { step?: { output: { status: string } } }).step?.output;
      if (output?.status === 'submitted' && failures-- > 0) throw new Error('connection reset');
    });
    await runMediaLane(ctx as never);
    expect(services.sleep).toHaveBeenCalledTimes(1);
    expect(services.generateVideo).toHaveBeenCalledTimes(1);
    expect(steps.get('media:gen_vid_1')).toEqual({
      mediaType: 'video',
      status: 'stored',
      assetId: 'ast_v',
    });
    expect(ctx.place).toHaveBeenCalledTimes(1);
  });

  it('does not write it again for a lease that is gone', async () => {
    const { ctx, services } = laneContext(async (change) => {
      const output = (change as { step?: { output: { status: string } } }).step?.output;
      if (output?.status === 'submitted') {
        throw new GenerationRunLeaseLostError({ runId: 'run-x', workerId: 'w', generation: 1 });
      }
    });
    await expect(runMediaLane(ctx as never)).rejects.toBeInstanceOf(GenerationRunLeaseLostError);
    expect(services.sleep).not.toHaveBeenCalled();
  });
});
