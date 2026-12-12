package org.auibar.aris.mobile.data.remote.dto

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A row of GET /api/v1/messages (services/message, table notifications) — what the web bell reads:
 * title ?? subject, body, readAt, metadata.link.
 */
@Serializable
data class NotificationDto(
    val id: String,
    val tenantId: String? = null,
    val userId: String? = null,
    /** IN_APP | EMAIL | SMS | PUSH */
    val channel: String? = null,
    val title: String? = null,
    val subject: String? = null,
    val body: String = "",
    val status: String? = null,
    /** kind (VALIDATION_PENDING, SUBMISSION_DECISION, correction-requested, VALIDATION_BACKLOG…), link, ids */
    val metadata: JsonObject? = null,
    val readAt: String? = null,
    val createdAt: String? = null,
) {
    val displayTitle: String get() = title ?: subject ?: ""
    val kind: String get() = (metadata?.get("kind") as? JsonPrimitive)?.content ?: "notification"
    val link: String? get() = (metadata?.get("link") as? JsonPrimitive)?.content
}
