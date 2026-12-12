package org.auibar.aris.mobile.data.remote.api

import io.ktor.client.HttpClient
import io.ktor.client.request.forms.formData
import io.ktor.client.request.forms.submitFormWithBinaryData
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.util.UUID
import javax.inject.Inject

/**
 * Form photo/file upload, as the web FileUploadField does it: POST /api/v1/drive/upload, then the answer
 * stored in the fiche is { id, name, url, size, mimeType }.
 */
class DriveApi @Inject constructor(
    private val client: HttpClient,
) {
    /** Throws on network/HTTP error (the fiche waits for the next send). */
    suspend fun uploadFormFile(file: File, mimeType: String, fieldCode: String): JsonObject {
        val response = client.submitFormWithBinaryData(
            url = "/api/v1/drive/upload",
            formData = formData {
                append("folder", "form-submissions/$fieldCode")
                append("file", file.readBytes(), Headers.build {
                    append(HttpHeaders.ContentDisposition, "filename=\"${file.name}\"")
                    append(HttpHeaders.ContentType, mimeType)
                })
            },
        )
        val text = response.bodyAsText()
        if (response.status.value !in 200..299) throw IllegalStateException("Upload → HTTP ${response.status.value}")
        val root = Json.parseToJsonElement(text) as? JsonObject ?: throw IllegalStateException("Upload: unexpected response")
        val uploaded = root["data"] as? JsonObject ?: root
        fun str(key: String) = (uploaded[key] as? JsonPrimitive)?.content
        return JsonObject(
            mapOf(
                "id" to JsonPrimitive(str("id") ?: str("fileId") ?: UUID.randomUUID().toString()),
                "name" to JsonPrimitive(file.name),
                "url" to JsonPrimitive(str("url") ?: str("path") ?: ""),
                "size" to JsonPrimitive(file.length()),
                "mimeType" to JsonPrimitive(mimeType),
            ),
        )
    }
}
