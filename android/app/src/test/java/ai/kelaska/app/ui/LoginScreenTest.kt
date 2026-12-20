package ai.kelaska.app.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import ai.kelaska.app.ui.screens.LoginScreen
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Uji UI native di JVM (Robolectric + Compose test rule): layar masuk benar-benar
 * dikomposisi, digambar, dan bisa disentuh tanpa emulator. Menjaga agar
 * resource (drawable/logo, tema) dan alur offline tetap hidup setelah perubahan.
 */
@RunWith(AndroidJUnit4::class)
// Application bawaan, bukan KelasKaApplication: SessionStore memakai AndroidKeyStore
// (EncryptedSharedPreferences) yang tidak disediakan lingkungan JVM Robolectric.
// Layar ponsel wajar (Pixel): tanpa ini Robolectric memakai layar 320×470 dp
// sehingga tombol di bagian bawah kolom gulir berada di luar layar.
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h891dp-420dpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LoginScreenTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun layarMasuk_menampilkanBrandTombolGoogleDanPerpustakaanOffline() {
        compose.setContent {
            KelasKaTheme {
                LoginScreen(
                    loading = false,
                    error = null,
                    pendingApproval = false,
                    onSignIn = { "" },
                )
            }
        }

        compose.onNodeWithText("Kelas Kecerdasan Artifisial").assertIsDisplayed()
        compose.onNodeWithText("Masuk dengan Google").assertIsDisplayed()
        compose.onNodeWithText("Buka Perpustakaan Offline").assertIsDisplayed()
    }

    @Test
    fun tombolPerpustakaanOffline_memanggilCallback() {
        var opened = 0
        compose.setContent {
            KelasKaTheme {
                LoginScreen(
                    loading = false,
                    error = null,
                    pendingApproval = false,
                    onSignIn = { "" },
                    onOpenOffline = { opened += 1 },
                )
            }
        }

        compose.onNodeWithText("Buka Perpustakaan Offline").performClick()

        assertEquals(1, opened)
    }

    @Test
    fun akunMenungguPersetujuan_menampilkanPesanPending() {
        compose.setContent {
            KelasKaTheme {
                LoginScreen(
                    loading = false,
                    error = null,
                    pendingApproval = true,
                    onSignIn = { "" },
                )
            }
        }

        compose.onNodeWithText("Akun menunggu persetujuan").assertIsDisplayed()
        compose.onNodeWithText("Masuk dengan Google").assertDoesNotExist()
    }

    @Test
    fun galatLogin_ditampilkanDiBawahTombol() {
        compose.setContent {
            KelasKaTheme {
                LoginScreen(
                    loading = false,
                    error = "Tidak dapat terhubung ke kelaska.riau.ai.",
                    pendingApproval = false,
                    onSignIn = { "" },
                )
            }
        }

        compose.onNodeWithText("Tidak dapat terhubung ke kelaska.riau.ai.").assertIsDisplayed()
    }
}
