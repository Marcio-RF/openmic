package io.github.marciorf.openmic.fake

import org.junit.Assert.assertEquals
import org.junit.Test

class IsEmulatorTest {
    @Test
    fun `the emulator of the SDK is one, and a phone or another emulator is not`() {
        for ((hardware, product, expected) in listOf(
            Triple("ranchu", "sdk_gphone64_x86_64", true),
            Triple("ranchu", "sdk_gphone16k_arm64", true),
            Triple("goldfish", "sdk_gphone_x86", true),
            Triple("qcom", "dm2qxxx", false),
            Triple("qcom", "sdk_gphone64_x86_64", false),
            Triple("ranchu", "dm2qxxx", false),
            Triple("vbox86", "vbox86p", false),
            Triple("", "", false),
            Triple(null, null, false),
        )) {
            assertEquals("$hardware, $product", expected, isEmulator(hardware, product))
        }
    }
}
