package org.auibar.aris.mobile.ui.notification

import kotlinx.serialization.json.Json
import org.auibar.aris.mobile.data.remote.dto.NotificationDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotificationLinksTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test
    fun `a server notification row is read like the web bell reads it`() {
        // services/message decision-notifier.ts: in-app row, no title column, kind + link in metadata
        val dto = json.decodeFromString<NotificationDto>(
            """{"id":"n1","tenantId":"t1","userId":"u1","channel":"IN_APP","subject":"Fiche returned",
                "body":"Your fiche was returned. Reason: GPS missing","status":"SENT",
                "metadata":{"kind":"SUBMISSION_DECISION","decision":"RETURNED","count":1,
                            "link":"/collecte/submissions/0f8fad5b-d9cb-469f-a165-70867728950e/review"},
                "readAt":null,"sentAt":"2026-12-11T08:00:00.000Z","createdAt":"2026-12-11T08:00:00.000Z"}""",
        )

        assertEquals("Fiche returned", dto.displayTitle)
        assertEquals("SUBMISSION_DECISION", dto.kind)
        assertEquals("review/0f8fad5b-d9cb-469f-a165-70867728950e", NotificationLinks.toRoute(dto.link))
    }

    @Test
    fun `web links open the matching screen`() {
        val id = "0f8fad5b-d9cb-469f-a165-70867728950e"
        assertEquals("review/$id", NotificationLinks.toRoute("/collecte/submissions/$id/edit"))
        assertEquals("review/$id", NotificationLinks.toRoute("/collecte/submissions/$id"))
        assertEquals("validation", NotificationLinks.toRoute("/workflow"))
        assertEquals("validation", NotificationLinks.toRoute("/workflow?tab=submitted"))
        assertNull(NotificationLinks.toRoute("/dashboard"))
        assertNull(NotificationLinks.toRoute(null))
    }
}
