package org.auibar.aris.mobile.data.remote.api

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.auibar.aris.mobile.data.remote.dto.CreateSubmissionBody
import org.auibar.aris.mobile.data.remote.dto.DuplicateOverride
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Responses taken from services/collecte (submission.service.ts submit() and the app error handler). */
class SubmissionApiTest {

    private val appJson = Json { ignoreUnknownKeys = true; isLenient = true; encodeDefaults = true; explicitNulls = false }
    private var lastPath = ""
    private var lastBody: JsonObject? = null

    private fun api(status: HttpStatusCode, body: String): SubmissionApi = SubmissionApi(client { status to body })

    private fun client(answer: () -> Pair<HttpStatusCode, String>): HttpClient = HttpClient(MockEngine { request ->
        lastPath = request.url.encodedPath
        lastBody = Json.parseToJsonElement((request.body as TextContent).text).jsonObject
        val (status, body) = answer()
        respond(body, status, headersOf(HttpHeaders.ContentType, "application/json"))
    }) {
        install(ContentNegotiation) { json(appJson) }
        defaultRequest { url("https://aris.test") }
    }

    private val body = CreateSubmissionBody(
        campaignId = "11111111-1111-1111-1111-111111111111",
        data = JsonObject(mapOf("species" to JsonPrimitive("bovine"))),
        clientKey = "a1b2c3d4e5f60718293a4b5c6d7e8f90",
        deviceId = "device-1",
        offlineCreatedAt = "2026-12-10T08:00:00Z",
    )

    @Test
    fun `posts to the web endpoint with the web body`() = runTest {
        api(HttpStatusCode.Created, """{"data":{"id":"srv-1"}}""").create(body)

        assertEquals("/api/v1/collecte/submissions", lastPath)
        val sent = lastBody!!
        assertEquals("a1b2c3d4e5f60718293a4b5c6d7e8f90", sent["clientKey"]!!.jsonPrimitive.content)
        assertEquals("bovine", sent["data"]!!.jsonObject["species"]!!.jsonPrimitive.content)
        assertFalse("no override unless the agent gave a reason", sent.containsKey("duplicateOverride"))
        assertFalse("templateId is not part of the schema", sent.containsKey("templateId"))
    }

    @Test
    fun `duplicate override reason is sent`() = runTest {
        api(HttpStatusCode.Created, """{"data":{"id":"srv-1"}}""")
            .create(body.copy(duplicateOverride = DuplicateOverride("Second herd, same village")))

        assertEquals(
            "Second herd, same village",
            lastBody!!["duplicateOverride"]!!.jsonObject["reason"]!!.jsonPrimitive.content,
        )
    }

    @Test
    fun `201 gives the server id`() = runTest {
        val result = api(HttpStatusCode.Created, """{"data":{"id":"srv-1","status":"SUBMITTED"}}""").create(body)

        assertEquals(CreateSubmissionResult.Created("srv-1", replayed = false), result)
    }

    @Test
    fun `replayed clientKey is a success`() = runTest {
        val result = api(HttpStatusCode.Created, """{"data":{"id":"srv-1"},"meta":{"replayed":true}}""").create(body)

        assertEquals(CreateSubmissionResult.Created("srv-1", replayed = true), result)
    }

    @Test
    fun `409 DUPLICATE_SUSPECTED keeps the candidates`() = runTest {
        val result = api(
            HttpStatusCode.Conflict,
            """{"statusCode":409,"message":"Similar fiches already exist in this campaign.",
               "duplicate":{"code":"DUPLICATE_SUSPECTED","action":"warn",
               "candidates":[{"id":"c1","submittedAt":"2026-12-09T10:00:00.000Z","submittedByName":"Amira","status":"SUBMITTED"}]}}""",
        ).create(body)

        assertTrue(result is CreateSubmissionResult.DuplicateSuspected)
        result as CreateSubmissionResult.DuplicateSuspected
        assertEquals("Similar fiches already exist in this campaign.", result.message)
        assertEquals(1, result.candidates.size)
    }

    @Test
    fun `409 DUPLICATE_EXACT and DUPLICATE_BLOCKED are refused`() = runTest {
        for (code in listOf("DUPLICATE_EXACT", "DUPLICATE_BLOCKED")) {
            val result = api(
                HttpStatusCode.Conflict,
                """{"statusCode":409,"message":"Refused","duplicate":{"code":"$code","action":null,"candidates":[]}}""",
            ).create(body)

            assertEquals(CreateSubmissionResult.Refused(409, "Refused", code), result)
        }
    }

    @Test
    fun `400 lists the refused fields`() = runTest {
        val result = api(
            HttpStatusCode.BadRequest,
            """{"statusCode":400,"message":"Submission data does not match template schema",
               "errors":[{"field":"/species","message":"Species is required"},{"field":"/count","message":"Count is required"}]}""",
        ).create(body)

        assertEquals(
            CreateSubmissionResult.Refused(
                400,
                "Submission data does not match template schema — species: Species is required; count: Count is required",
            ),
            result,
        )
    }

    @Test
    fun `closed campaign and no access are refused with the server message`() = runTest {
        val closed = api(
            HttpStatusCode.BadRequest,
            """{"statusCode":400,"message":"Campaign has ended. Submissions are no longer accepted after 2026-11-30 (24h grace period expired)"}""",
        ).create(body)
        val hidden = api(HttpStatusCode.NotFound, """{"statusCode":404,"message":"Campaign x not found"}""").create(body)

        assertEquals(400, (closed as CreateSubmissionResult.Refused).statusCode)
        assertTrue(closed.message.startsWith("Campaign has ended"))
        assertEquals(CreateSubmissionResult.Refused(404, "Campaign x not found"), hidden)
    }

    @Test
    fun `server errors and expired session are retried`() = runTest {
        for (status in listOf(HttpStatusCode.InternalServerError, HttpStatusCode.BadGateway, HttpStatusCode.Unauthorized, HttpStatusCode.TooManyRequests)) {
            val result = api(status, """{"statusCode":${status.value},"message":"x"}""").create(body)
            assertTrue("$status should be retried", result is CreateSubmissionResult.Retry)
        }
    }

    @Test
    fun `network failure is retried`() = runTest {
        val api = SubmissionApi(HttpClient(MockEngine { throw IOException("Connection reset") }) {
            install(ContentNegotiation) { json(appJson) }
            defaultRequest { url("https://aris.test") }
        })

        assertTrue(api.create(body) is CreateSubmissionResult.Retry)
    }

    @Test
    fun `HTML error page from the gateway is retried, not trusted`() = runTest {
        val result = api(HttpStatusCode.ServiceUnavailable, "<html>503</html>").create(body)

        assertTrue(result is CreateSubmissionResult.Retry)
    }
}
