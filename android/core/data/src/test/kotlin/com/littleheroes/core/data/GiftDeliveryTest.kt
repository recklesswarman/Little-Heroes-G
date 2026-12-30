package com.littleheroes.core.data

import com.littleheroes.core.contract.WebData
import kotlinx.serialization.json.jsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GiftDeliveryTest {
    @Test
    fun `finds the same kids and wraps the same boxes as the web`() {
        val cases = WebData.load("gift_delivery").jsonArray.map { fromJson(it).asFields()!! }
        assertTrue(cases.size > 10)
        for (case in cases) {
            val args = case["args"] as List<*>
            val item = args[if (case["fn"] == "wrapAgain") 1 else 0].asFields()!!
            fun texts(at: Int) = (args[at] as List<*>).map { it as String }
            val mine: Any? = when (case["fn"]) {
                "wrapAgain" -> wrapAgain(args[0], item, args[2] as String, texts(3), args[4] as String)
                "kidsNotHolding" -> kidsNotHolding(item, texts(1), listOfFields(args[2]))
                else -> kidsWithoutGift(item, texts(1), listOfFields(args[2]), listOfFields(args[3]), listOfFields(args[4])).map { mapOf("heroId" to it.heroId, "uniqueSuffix" to it.uniqueSuffix) }
            }
            assertEquals("${case["fn"]} $args", case["result"], mine)
        }
    }
}
