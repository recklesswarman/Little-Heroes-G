package com.littleheroes.app

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

/**
 * The finished app keeps the texts and pictures of all modules in one list. When two modules use the same
 * name, only one of the two stays, and the other module's page shows the wrong words.
 */
class ResourceNamesTest {
    @Test
    fun noTwoModulesShareAName() {
        val android = File("..").canonicalFile
        val modules = android.walkTopDown()
            .onEnter { it.name != "build" && it.name != "buildSrc" && !it.name.startsWith(".") }
            .filter { it.isDirectory && it.path.endsWith("src/main/res") }
            .toList()
        assertTrue("Found the texts of only ${modules.size} modules", modules.size > 20)

        val owners = modules
            .flatMap { res -> namesIn(res).map { it to res.relativeTo(android).path.removeSuffix("/src/main/res") } }
            .groupBy({ it.first }, { it.second })
        val shared = owners.filterValues { it.size > 1 }.map { (name, places) -> "$name in ${places.sorted().joinToString()}" }
        assertEquals("Give each module a name of its own", emptyList<String>(), shared.sorted())
    }

    /** Such as "string/join_title" and "drawable/ic_more_lock". */
    private fun namesIn(res: File): Set<String> = res.walkTopDown().filter { it.isFile }.flatMap { file ->
        val type = file.parentFile?.name.orEmpty().substringBefore('-')
        if (type != "values") return@flatMap sequenceOf("$type/${file.name.substringBefore('.')}")
        val items = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).documentElement.childNodes
        (0 until items.length).asSequence().mapNotNull { items.item(it) as? Element }
            .map { "${it.tagName}/${it.getAttribute("name")}" }
    }.toSet()
}
