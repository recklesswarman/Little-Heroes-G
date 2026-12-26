package com.littleheroes.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PinRulesTest {
    /** The same examples as scratch/verify_parent_pin_validation.mjs, so the app and the server agree. */
    @Test
    fun `obvious PINs and wrong lengths are refused`() {
        for (pin in listOf("", "123", "123456789", "12a4")) assertEquals(PinProblem.Length, pinProblem(pin))
        for (pin in listOf("0000", "99999999", "1234", "2345", "8765", "87654321")) assertEquals(PinProblem.TooEasy, pinProblem(pin))
        for (pin in listOf("1357", "1233", "7898", "90210", "12345679")) assertNull(pinProblem(pin))
    }
}
