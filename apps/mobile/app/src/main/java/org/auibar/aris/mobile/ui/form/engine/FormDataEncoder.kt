package org.auibar.aris.mobile.ui.form.engine

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.auibar.aris.mobile.ui.form.model.FormField
import org.auibar.aris.mobile.ui.form.model.FormFieldType

/**
 * Form answers are kept as strings while the agent types; they are sent with the same JSON types
 * as the web form (FieldRenderer.tsx): numbers as numbers, multi-select as arrays, toggles as booleans,
 * a GPS point as { lat, lng }, a photo as the uploaded file object.
 */
object FormDataEncoder {

    /** Prefix of a photo/file taken on the phone and not uploaded yet (uploaded when the fiche is sent). */
    const val LOCAL_FILE_PREFIX = "local:"

    fun encode(field: FormField?, value: String): JsonElement? = when (field?.type) {
        FormFieldType.NUMBER -> {
            val v = value.trim()
            if (v.isEmpty()) null
            else v.toLongOrNull()?.let { JsonPrimitive(it) } ?: v.toDoubleOrNull()?.let { JsonPrimitive(it) } ?: JsonPrimitive(v)
        }
        FormFieldType.MULTI_SELECT -> JsonArray(value.split(",").map { it.trim() }.filter { it.isNotEmpty() }.map { JsonPrimitive(it) })
        FormFieldType.TOGGLE -> when (value.trim().lowercase()) {
            "true" -> JsonPrimitive(true)
            "false" -> JsonPrimitive(false)
            "" -> null
            else -> JsonPrimitive(value)
        }
        FormFieldType.LOCATION -> parseLatLng(value)?.let { (lat, lng) ->
            JsonObject(mapOf("lat" to JsonPrimitive(lat), "lng" to JsonPrimitive(lng)))
        } ?: if (value.isBlank()) null else JsonPrimitive(value)
        FormFieldType.PHOTO_CAPTURE, FormFieldType.FILE_UPLOAD -> when {
            value.isBlank() -> null
            value.trimStart().startsWith("{") -> runCatching { Json.parseToJsonElement(value) }.getOrElse { JsonPrimitive(value) }
            else -> JsonPrimitive(value)
        }
        else -> JsonPrimitive(value)
    }

    /** Server answer → the string the form keeps (reverse of [encode]). */
    fun decode(field: FormField?, element: JsonElement): String = when {
        element is JsonNull -> ""
        field?.type == FormFieldType.LOCATION && element is JsonObject -> {
            val lat = (element["lat"] ?: element["latitude"]) as? JsonPrimitive
            val lng = (element["lng"] ?: element["longitude"]) as? JsonPrimitive
            if (lat != null && lng != null) "${lat.content}, ${lng.content}" else element.toString()
        }
        element is JsonPrimitive -> element.contentOrNull.orEmpty()
        element is JsonArray -> element.joinToString(",") { (it as? JsonPrimitive)?.content ?: it.toString() }
        else -> element.toString()
    }

    fun parseLatLng(value: String): Pair<Double, Double>? {
        val parts = value.split(",").map { it.trim() }
        if (parts.size < 2) return null
        val lat = parts[0].toDoubleOrNull() ?: return null
        val lng = parts[1].toDoubleOrNull() ?: return null
        return lat to lng
    }
}
