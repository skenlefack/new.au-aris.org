package org.auibar.aris.mobile.data.remote.api

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test

/** Requests and responses of the web /workflow page (services/collecte routes/submissions.ts). */
class ValidationApiTest {

    private val requests = mutableListOf<HttpRequestData>()

    private fun api(status: HttpStatusCode = HttpStatusCode.OK, body: String): ValidationApi =
        ValidationApi(HttpClient(MockEngine { request ->
            requests += request
            respond(body, status, headersOf(HttpHeaders.ContentType, "application/json"))
        }) {
            install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true; explicitNulls = false }) }
            defaultRequest { url("https://aris.test") }
        })

    @Test
    fun `queue query matches the web tab request`() = runTest {
        val (items, total) = api(
            body = """{"data":[{"id":"f1","status":"SUBMITTED","submittedBy":"u2","submittedByName":"Amira",
                       "campaignName":{"en":"Disease mapping","fr":"Cartographie"},"data":{"species":"goat"}}],
                       "meta":{"total":37,"page":1,"limit":20}}""",
        ).listSubmissions("SUBMITTED", ReviewScope.TO_REVIEW, "me-1", page = 1, limit = 20)

        val url = requests.single().url
        assertEquals("/api/v1/collecte/submissions", url.encodedPath)
        assertEquals("SUBMITTED", url.parameters["status"])
        assertEquals("toReview", url.parameters["scope"])
        assertEquals("me-1", url.parameters["agent"])
        assertEquals("20", url.parameters["limit"])
        assertEquals(37, total)
        assertEquals("Amira", items.single().submittedByName)
        assertEquals("Cartographie", items.single().campaignLabel("fr"))
    }

    @Test
    fun `tab count reads meta total with limit 1`() = runTest {
        val n = api(body = """{"data":[],"meta":{"total":12}}""").count("RETURNED", ReviewScope.ALL, "me-1")

        assertEquals(12, n)
        assertEquals("1", requests.single().url.parameters["limit"])
        assertEquals("all", requests.single().url.parameters["scope"])
    }

    @Test
    fun `decision is a PATCH status with the reason`() = runTest {
        api(body = """{"data":{"id":"f1","status":"RETURNED"}}""").setStatus("f1", "RETURNED", "GPS missing")

        val req = requests.single()
        assertEquals(HttpMethod.Patch, req.method)
        assertEquals("/api/v1/collecte/submissions/f1/status", req.url.encodedPath)
        val body = Json.parseToJsonElement((req.body as TextContent).text).jsonObject
        assertEquals("RETURNED", body["status"]!!.jsonPrimitive.content)
        assertEquals("GPS missing", body["reason"]!!.jsonPrimitive.content)
    }

    @Test
    fun `validate sends no reason`() = runTest {
        api(body = """{"data":{"id":"f1"}}""").setStatus("f1", "VALIDATED", null)

        val body = Json.parseToJsonElement((requests.single().body as TextContent).text).jsonObject
        assertFalse(body.containsKey("reason"))
    }

    @Test
    fun `server refusal surfaces its message`() = runTest {
        try {
            api(HttpStatusCode.Forbidden, """{"statusCode":403,"message":"Not authorized to update this submission status"}""")
                .setStatus("f1", "VALIDATED", null)
            fail("expected an exception")
        } catch (e: ValidationApiException) {
            assertEquals(403, e.statusCode)
            assertEquals("Not authorized to update this submission status", e.message)
        }
    }

    @Test
    fun `review history is read`() = runTest {
        val history = api(
            body = """{"data":[{"id":"a1","action":"RETURN","reason":"GPS missing","at":"2026-12-10T09:00:00Z",
                       "actor":{"id":"u9","role":"DATA_STEWARD","name":"Nada"}}]}""",
        ).reviewHistory("f1")

        assertEquals("/api/v1/collecte/submissions/f1/review-history", requests.single().url.encodedPath)
        assertEquals("RETURN", history.single().action)
        assertEquals("Nada", history.single().actor?.name)
    }
}
