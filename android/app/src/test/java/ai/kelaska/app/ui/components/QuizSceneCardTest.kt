package ai.kelaska.app.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import ai.kelaska.app.ui.KelasKaTheme
import ai.kelaska.app.ui.SceneQuizState
import ai.kelaska.app.util.QuizGrading
import ai.kelaska.app.util.QuizKind
import ai.kelaska.app.util.QuizOption
import ai.kelaska.app.util.QuizQuestion
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Alur kuis native di JVM (Robolectric): memilih jawaban, memeriksa nilai,
 * melihat pembahasan, lalu mengulang kuis. Memakai [QuizGrading] yang sama
 * dengan ViewModel kursus.
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h891dp-420dpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuizSceneCardTest {

    @get:Rule
    val compose = createComposeRule()

    private val questions = listOf(
        QuizQuestion(
            id = "q1",
            kind = QuizKind.SINGLE,
            text = "Apa ibu kota Indonesia?",
            options = listOf(
                QuizOption("Jakarta", "A"),
                QuizOption("Bandung", "B"),
            ),
            answer = listOf("A"),
            analysis = "Jakarta adalah ibu kota negara Indonesia.",
            points = 2,
            autoGradable = true,
        ),
        QuizQuestion(
            id = "q2",
            kind = QuizKind.SHORT_ANSWER,
            text = "Jelaskan proses terjadinya hujan.",
            options = emptyList(),
            answer = emptyList(),
            analysis = null,
            points = 1,
            autoGradable = false,
        ),
    )

    @Test
    fun jawabanBenar_menampilkanSkorDanPembahasan_laluBisaDiulang() {
        compose.setContent {
            var state by remember { mutableStateOf(SceneQuizState()) }
            KelasKaTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                QuizSceneCard(
                    title = "Kuis Geografi",
                    quizState = state,
                    questions = questions,
                    onSelect = { question, value, checked ->
                        if (!state.checked) {
                            val existing = state.selected[question.id].orEmpty()
                            val updated = when (question.kind) {
                                QuizKind.SINGLE -> if (checked) setOf(value) else emptySet()
                                QuizKind.MULTIPLE -> if (checked) existing + value else existing - value
                                QuizKind.SHORT_ANSWER -> existing
                            }
                            state = state.copy(selected = state.selected + (question.id to updated))
                        }
                    },
                    onCheck = {
                        val result = QuizGrading.grade(questions, state.selected)
                        state = state.copy(
                            checked = true,
                            scoreEarned = result.earned,
                            scoreTotal = result.total,
                            autoGraded = result.autoGraded,
                        )
                    },
                    onReset = { state = SceneQuizState() },
                )
                }
            }
        }

        compose.onNodeWithText("Kuis Geografi").assertIsDisplayed()

        compose.onNodeWithText("Soal esai — tidak dinilai otomatis.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Jakarta").performScrollTo().performClick()
        compose.onNodeWithText("Periksa Jawaban").performScrollTo().performClick()

        // Hanya soal pilihan tunggal yang dinilai otomatis (2 poin); esai dilewati.
        compose.onNodeWithText("Skor: 2 / 2").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("1 soal dinilai otomatis. Soal esai tidak dinilai.").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Pembahasan: Jakarta adalah ibu kota negara Indonesia.").performScrollTo().assertIsDisplayed()

        compose.onNodeWithText("Ulangi Kuis").performScrollTo().performClick()
        compose.onNodeWithText("Periksa Jawaban").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun jawabanSalah_tidakMendapatPoin() {
        compose.setContent {
            var state by remember { mutableStateOf(SceneQuizState()) }
            KelasKaTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                QuizSceneCard(
                    title = "Kuis Geografi",
                    quizState = state,
                    questions = questions.take(1),
                    onSelect = { question, value, checked ->
                        if (!state.checked) {
                            state = state.copy(selected = state.selected + (question.id to if (checked) setOf(value) else emptySet()))
                        }
                    },
                    onCheck = {
                        val result = QuizGrading.grade(questions.take(1), state.selected)
                        state = state.copy(
                            checked = true,
                            scoreEarned = result.earned,
                            scoreTotal = result.total,
                            autoGraded = result.autoGraded,
                        )
                    },
                    onReset = { state = SceneQuizState() },
                )
                }
            }
        }

        compose.onNodeWithText("Bandung").performScrollTo().performClick()
        compose.onNodeWithText("Periksa Jawaban").performScrollTo().performClick()

        compose.onNodeWithText("Skor: 0 / 2").performScrollTo().assertIsDisplayed()
    }
}
