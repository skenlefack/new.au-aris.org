package org.auibar.aris.mobile.ui.form

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

class MergeCorrectionTest {

    private val original = Json.parseToJsonElement(
        """{"goats_count":"12","production_system":"pastoral",
            "admin_location":{"level_0":"BI","level_1":"g1","level_2":"g2","zone_id":"z9"},
            "__meta_species":{"code":"GOAT"},"ext_field":"from campaign extension"}""",
    ).jsonObject

    private val initial = mapOf(
        "goats_count" to "12", "production_system" to "pastoral",
        "admin_location.level_0" to "BI", "admin_location.level_1" to "g1", "admin_location.level_2" to "g2",
    )

    @Test
    fun `only changed answers replace the server copy`() {
        val current = initial + ("goats_count" to "15")
        val edited = Json.parseToJsonElement(
            """{"goats_count":"15","production_system":"pastoral","admin_location":{"level_0":"BI","level_1":"g1","level_2":"g2"}}""",
        ).jsonObject

        val merged = mergeCorrection(original, edited, initial, current)

        assertEquals("\"15\"", merged["goats_count"].toString())
        // untouched admin location keeps the zone_id the form does not show
        assertEquals("\"z9\"", merged["admin_location"]!!.jsonObject["zone_id"].toString())
        assertEquals(original["__meta_species"], merged["__meta_species"])
        assertEquals(original["ext_field"], merged["ext_field"])
    }

    @Test
    fun `a changed admin level replaces the whole location`() {
        val current = initial + ("admin_location.level_2" to "g3")
        val edited = Json.parseToJsonElement(
            """{"admin_location":{"level_0":"BI","level_1":"g1","level_2":"g3"}}""",
        ).jsonObject

        val merged = mergeCorrection(original, edited, initial, current)

        assertEquals("\"g3\"", merged["admin_location"]!!.jsonObject["level_2"].toString())
        assertEquals("\"12\"", merged["goats_count"].toString())
    }
}
