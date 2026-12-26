package com.littleheroes.core.data

enum class PinProblem { Length, TooEasy }

/** Why a new parent PIN can't be used, or null. The server has the same rule: shared/ledger/parentPin.js. */
fun pinProblem(pin: String): PinProblem? {
    if (pin.length !in 4..8 || pin.any { it !in '0'..'9' }) return PinProblem.Length
    val steps = pin.zipWithNext { a, b -> b - a }.distinct()
    return PinProblem.TooEasy.takeIf { steps.size == 1 && steps.single() in -1..1 }
}
