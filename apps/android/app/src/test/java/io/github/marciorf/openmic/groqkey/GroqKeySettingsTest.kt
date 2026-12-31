package io.github.marciorf.openmic.groqkey

import io.github.marciorf.openmic.core.Core
import io.github.marciorf.openmic.core.DocumentFolder
import io.github.marciorf.openmic.core.HttpAdapter
import io.github.marciorf.openmic.core.Ports
import io.github.marciorf.openmic.core.coreBundle
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class GroqKeySettingsTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val file get() = File(folder.root, "groq-key")
    private var checks = 0

    @Test
    fun `without a saved key there is nothing to check`() = test {
        val settings = settings { KeyState.Valid }

        assertEquals(GroqKeyState(Saved.None), settings.ready())
        settings.check().join()

        assertEquals(GroqKeyState(Saved.None), settings.state.value)
        assertEquals(0, checks)
    }

    @Test
    fun `a saved key shows its last 4 characters at the start, without asking Groq`() = test {
        vault().save(GroqKey.parse(FAKE_KEY)!!)

        val state = settings { KeyState.Valid }.ready()

        assertEquals(GroqKeyState(Saved.Key("WXYZ", Check.NotChecked)), state)
        assertEquals(0, checks)
    }

    @Test
    fun `a new key is saved and then checked`() = test {
        val settings = settings {
            assertEquals("WXYZ", vault().read()?.last4)
            KeyState.Refused
        }
        settings.ready()

        settings.save(" $FAKE_KEY\n").join()

        assertEquals(GroqKeyState(Saved.Key("WXYZ", KeyState.Refused)), settings.state.value)
    }

    @Test
    fun `what cannot be a key is not saved, and the old one stays as it was`() = test {
        val settings = settings { KeyState.Valid }
        settings.ready()
        settings.save(FAKE_KEY).join()

        settings.save("not a key").join()

        val state = GroqKeyState(Saved.Key("WXYZ", KeyState.Valid), SaveError.MALFORMED)
        assertEquals(state, settings.state.value)
        assertEquals(1, checks)
        settings.save(FAKE_KEY).join()
        assertEquals(null, settings.state.value.saveError)
    }

    @Test
    fun `a save that fails tells what is in the vault`() = test {
        vault().save(GroqKey.parse(FAKE_KEY)!!)
        val settings = settings(vault(CannotEncrypt)) { KeyState.Valid }
        settings.ready()

        settings.save("another-made-up-key-for-tests-1234").join()

        assertEquals(GroqKeyState(Saved.Key("WXYZ", Check.NotChecked), SaveError.VAULT), settings.state.value)
        assertEquals(0, checks)
    }

    @Test
    fun `a key that Android cannot read is not shown as missing`() = test {
        vault().save(GroqKey.parse(FAKE_KEY)!!)

        assertEquals(GroqKeyState(Saved.Unreadable), settings(vault(BrokenCipher)) { KeyState.Valid }.ready())
    }

    @Test
    fun `a check that fails says nothing about the key`() = test {
        val settings = settings { error("the core stopped") }
        settings.ready()

        settings.save(FAKE_KEY).join()

        assertEquals(GroqKeyState(Saved.Key("WXYZ", Check.Failed)), settings.state.value)
    }

    @Test
    fun `a key that is gone when it is checked is shown as missing`() = test {
        val settings = settings { KeyState.Missing }
        settings.ready()

        settings.save(FAKE_KEY).join()

        assertEquals(GroqKeyState(Saved.None), settings.state.value)
    }

    @Test
    fun `a key that Groq refuses in a Ditado is no longer shown as valid`() = test {
        val settings = settings { KeyState.Valid }
        settings.ready()
        settings.onRefused()
        assertEquals("there is no key", GroqKeyState(Saved.None), settings.state.value)
        settings.save(FAKE_KEY).join()

        settings.onRefused()

        assertEquals(GroqKeyState(Saved.Key("WXYZ", KeyState.Refused)), settings.state.value)
        assertEquals(1, checks)
        settings.check().join()
        assertEquals("a new check has the last word", GroqKeyState(Saved.Key("WXYZ", KeyState.Valid)), settings.state.value)
    }

    @Test
    fun `a refusal does not take the place of a check that is still running`() = test {
        val answer = CompletableDeferred<KeyState>()
        val settings = settings { answer.await() }
        settings.ready()
        val saving = settings.save(FAKE_KEY)
        val checking = settings.state.first { (it.saved as? Saved.Key)?.check == Check.Checking }

        settings.onRefused()

        assertEquals(checking, settings.state.value)
        answer.complete(KeyState.Valid)
        saving.join()
    }

    @Test
    fun `while one check runs, another one and a save do nothing`() = test {
        val answer = CompletableDeferred<KeyState>()
        val settings = settings { answer.await() }
        settings.ready()
        val saving = settings.save(FAKE_KEY)
        val checking = GroqKeyState(Saved.Key("WXYZ", Check.Checking), busy = true)
        settings.state.first { it == checking }

        settings.check().join()
        settings.save("another-made-up-key-for-tests-1234").join()

        assertEquals(checking, settings.state.value)
        answer.complete(KeyState.Valid)
        saving.join()
        assertEquals(GroqKeyState(Saved.Key("WXYZ", KeyState.Valid)), settings.state.value)
        assertEquals(1, checks)
    }

    /** All but the Keystore, the screen and Groq: this answers in place of Groq. */
    @Test
    fun `the core checks the key that the adapter reads, and never gets it`() = test {
        val answers = mapOf(
            200 to KeyState.Valid,
            401 to KeyState.Refused,
            503 to KeyState.Unverified(503),
        )
        for ((status, expected) in answers) {
            val authorizations = mutableListOf<String?>()
            val groq = OkHttpClient.Builder().addInterceptor { chain ->
                authorizations += chain.request().header("Authorization")
                Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(status).message("")
                    .body("Your key is $FAKE_KEY".toResponseBody()).build()
            }.build()
            val vault = vault()
            val documents = folder.newFolder("documents-$status")
            // Everything that the core gets from the network goes to a document.
            val bundle = "$coreBundle;" + """{
              const { createCore } = OpenMicCore;
              OpenMicCore = { ...OpenMicCore, createCore: (ports) => createCore({ ...ports, http: {
                send: async (request) => {
                  const result = await ports.http.send(request);
                  await ports.storage.write("seen", result);
                  return result;
                },
              } }) };
            }"""
            val ports = Ports(HttpAdapter(folder.root, vault::read, groq), DocumentFolder(documents), { 0 }, { "" })
            Core.load(bundle, ports).use { core ->
                val settings = settings(vault) { Json.decodeFromJsonElement(core.call("validateKey")) }
                settings.ready()

                settings.save(FAKE_KEY).join()

                assertEquals(GroqKeyState(Saved.Key("WXYZ", expected)), settings.state.value)
            }
            assertEquals(listOf<String?>("Bearer $FAKE_KEY"), authorizations)
            val seen = File(documents, "seen.json").readText()
            assertTrue(seen, "Your key is [key]" in seen)
            assertFalse(seen, FAKE_KEY in seen)
        }
    }

    private fun vault(cipher: KeyCipher = FakeCipher) = KeyVault(file, cipher) {}

    private fun CoroutineScope.settings(vault: KeyVault = vault(), validate: suspend () -> KeyState) =
        GroqKeySettings(this, vault) {
            checks++
            validate()
        }

    /** After it read the vault. */
    private suspend fun GroqKeySettings.ready() = state.first { it.saved != Saved.Loading && !it.busy }

    private fun test(body: suspend CoroutineScope.() -> Unit) = runBlocking {
        withTimeout(10_000, body)
    }

    private object CannotEncrypt : KeyCipher by FakeCipher {
        override fun encrypt(plain: ByteArray): ByteArray = BrokenCipher.encrypt(plain)
    }
}
