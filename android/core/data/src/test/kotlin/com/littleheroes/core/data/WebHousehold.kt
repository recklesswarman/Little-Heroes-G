package com.littleheroes.core.data

/**
 * A made-up family as the website's own code saves it, from scratch/verify_android_household_doc.mjs.
 * [FakeDocuments] checks every field of the household document against it. A field in a wrong place
 * would look right in a test and be missing in a real family.
 */
internal object WebHousehold {
    private val file = parseJsonObject(checkNotNull(javaClass.classLoader?.getResource("web_household.json")).readText())!!
    val document: Fields = file["document"].asFields()!!

    /** Only the server writes these. */
    private val fromServer = setOf("domainSyncMode")
    /** Not saved any more, but old households have them. */
    private val fromBefore = setOf("pets")
    private val places = names("top") + fromServer + names("snapshot").map { "$SNAPSHOT.$it" }

    private fun names(list: String) = (file[list] as List<*>).map { it as String }
    private fun isHousehold(path: String) = path.startsWith("households/") && path.count { it == '/' } == 1
    private fun isSaved(field: String) = places.any { field == it || field.startsWith("$it.") }

    /** A field that is read from both places has to be in one of them. */
    fun checkRead(path: String, fields: Array<out String>) {
        if (!isHousehold(path)) return
        check(fields.isNotEmpty()) { "Name the fields that are read from the household, so they can be checked." }
        val lost = fields.map { it.removePrefix("$SNAPSHOT.") }.distinct()
            .filter { name -> name.substringBefore('.') !in fromBefore && fields.none { it.removePrefix("$SNAPSHOT.") == name && isSaved(it) } }
        check(lost.isEmpty()) { "The website doesn't save $lost there. See HouseholdFields.kt." }
    }

    fun checkWrite(path: String, fields: Set<String>) {
        if (!isHousehold(path)) return
        val lost = fields.filterNot(::isSaved)
        check(lost.isEmpty()) { "The website doesn't look for $lost there. See HouseholdFields.kt." }
    }
}
