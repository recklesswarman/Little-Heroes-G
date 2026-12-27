package com.littleheroes.core.data

/** Why something didn't work, in terms a screen can act on. */
enum class Reason {
    /** No connection, or the server didn't answer in time. Trying again is safe. */
    Offline,

    /** Wrong PIN, password or code. */
    WrongSecret,

    /** Too many tries. */
    TooManyTries,

    /** The parent closed the unlock screen. */
    Cancelled,

    /** This device or account isn't allowed to do this. */
    NotAllowed,

    /** It is gone, or someone already answered it. */
    NoLongerThere,

    /** The server refused for a reason it explains in [HeroException.serverMessage]. */
    Refused,

    Unknown,
}

class HeroException(
    val reason: Reason,
    /** English text from the server. Only worth showing for [Reason.Refused]. */
    val serverMessage: String? = null,
    cause: Throwable? = null,
    /** For [Reason.TooManyTries], when it is known. */
    val waitMinutes: Int? = null,
) : Exception(serverMessage ?: reason.name, cause)
