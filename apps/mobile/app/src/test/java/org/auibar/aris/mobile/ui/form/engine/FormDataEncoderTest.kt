package org.auibar.aris.mobile.ui.form.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.auibar.aris.mobile.ui.form.model.FieldCondition
import org.auibar.aris.mobile.ui.form.model.FormField
import org.auibar.aris.mobile.ui.form.model.FormFieldType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Answers must reach the server with the JSON types the web form sends (FieldRenderer.tsx). */
class FormDataEncoderTest {

    private fun f(type: FormFieldType) = FormField(key = "k", label = "K", type = type)

    @Test
    fun `numbers are JSON numbers`() {
        assertEquals(JsonPrimitive(12L), FormDataEncoder.encode(f(FormFieldType.NUMBER), "12"))
        assertEquals(JsonPrimitive(2.5), FormDataEncoder.encode(f(FormFieldType.NUMBER), "2.5"))
        assertNull(FormDataEncoder.encode(f(FormFieldType.NUMBER), " "))
    }

    @Test
    fun `multi-select is an array and toggle a boolean`() {
        assertEquals(
            JsonArray(listOf(JsonPrimitive("goat"), JsonPrimitive("sheep"))),
            FormDataEncoder.encode(f(FormFieldType.MULTI_SELECT), "goat, sheep"),
        )
        assertEquals(JsonPrimitive(true), FormDataEncoder.encode(f(FormFieldType.TOGGLE), "true"))
        assertEquals(JsonPrimitive(false), FormDataEncoder.encode(f(FormFieldType.TOGGLE), "false"))
    }

    @Test
    fun `gps point is lat lng object`() {
        val point = FormDataEncoder.encode(f(FormFieldType.LOCATION), "-3.382100, 29.364400") as JsonObject
        assertEquals(-3.3821, (point["lat"] as JsonPrimitive).content.toDouble(), 1e-9)
        assertEquals(29.3644, (point["lng"] as JsonPrimitive).content.toDouble(), 1e-9)
    }

    @Test
    fun `photo stays local until sent, uploaded object is kept`() {
        assertEquals(JsonPrimitive("local:/data/p.jpg"), FormDataEncoder.encode(f(FormFieldType.PHOTO_CAPTURE), "local:/data/p.jpg"))
        val uploaded = FormDataEncoder.encode(f(FormFieldType.PHOTO_CAPTURE), """{"id":"d1","url":"https://x/p.jpg"}""")
        assertTrue(uploaded is JsonObject)
    }

    @Test
    fun `text stays text`() {
        assertEquals(JsonPrimitive("Kirundo"), FormDataEncoder.encode(f(FormFieldType.TEXT), "Kirundo"))
        assertEquals(JsonPrimitive("x"), FormDataEncoder.encode(null, "x"))
    }

    @Test
    fun `server answers come back as form strings`() {
        assertEquals("12", FormDataEncoder.decode(f(FormFieldType.NUMBER), JsonPrimitive(12)))
        assertEquals("goat,sheep", FormDataEncoder.decode(f(FormFieldType.MULTI_SELECT), JsonArray(listOf(JsonPrimitive("goat"), JsonPrimitive("sheep")))))
        assertEquals(
            "-3.38, 29.36",
            FormDataEncoder.decode(f(FormFieldType.LOCATION), JsonObject(mapOf("lat" to JsonPrimitive(-3.38), "lng" to JsonPrimitive(29.36)))),
        )
    }

    @Test
    fun `required field hidden by a condition is not checked`() {
        val vaccinated = FormField(key = "vaccinated", label = "Vaccinated", type = FormFieldType.TOGGLE)
        val vaccineDate = FormField(
            key = "vaccine_date", label = "Vaccine date", type = FormFieldType.DATE, required = true,
            conditions = listOf(FieldCondition(field = "vaccinated", operator = "isTrue", value = null, action = "show")),
        )
        val hidden = FormField(key = "internal", label = "Internal", type = FormFieldType.TEXT, required = true, hidden = true)
        val validator = FormValidator()

        assertTrue(validator.validate(listOf(vaccinated, vaccineDate, hidden), mapOf("vaccinated" to "false")).isEmpty())
        assertEquals(
            listOf("vaccine_date"),
            validator.validate(listOf(vaccinated, vaccineDate, hidden), mapOf("vaccinated" to "true")).map { it.field },
        )
    }

    @Test
    fun `labels follow the user language`() {
        val schema = """{"sections":[{"id":"s","name":{"en":"Herd","fr":"Troupeau"},"fields":[
            {"id":"a","code":"goats","type":"number","label":{"en":"Goats","fr":"Chèvres","pt":"Cabras"}},
            {"id":"b","code":"sheep","type":"number","label":{"en":"Sheep"}}]}]}"""

        val fr = FormSchemaParser("fr").parse(schema, "{}").associate { it.key to it.label }
        val pt = FormSchemaParser("pt").parse(schema, "{}").associate { it.key to it.label }

        assertEquals("Chèvres", fr["goats"])
        assertEquals("Sheep", fr["sheep"])
        assertEquals("Cabras", pt["goats"])
        assertEquals("Troupeau", FormSchemaParser("fr").parse(schema, "{}").first().sectionName)
    }
}
