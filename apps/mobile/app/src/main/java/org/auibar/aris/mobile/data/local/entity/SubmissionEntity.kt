package org.auibar.aris.mobile.data.local.entity

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "submissions",
    indices = [
        Index("campaignId"),
        Index("syncStatus"),
        Index("tenantId"),
        Index("offlineCreatedAt"),
        Index("serverId"),
    ],
)
data class SubmissionEntity(
    @PrimaryKey val id: String,
    val tenantId: String,
    val campaignId: String,
    val templateId: String,
    val data: String,
    val gpsLat: Double?,
    val gpsLng: Double?,
    val gpsAccuracy: Float?,
    val offlineCreatedAt: Long,
    val syncedAt: Long?,
    val syncStatus: String,
    val serverErrors: String?,
    val serverData: String? = null,
    val workflowLevel: Int = 0,
    val workflowStatus: String? = null,
    val qualityGateResults: String? = null,
    val domain: String? = null,
    /** Id given by the server once the fiche is received (POST /collecte/submissions). */
    val serverId: String? = null,
    /** Reason the agent gave to send a probable duplicate anyway. */
    val duplicateReason: String? = null,
) {
    /** Idempotency key sent with the fiche: same fiche, same key, however many times it is re-sent. */
    val clientKey: String get() = id.replace("-", "")
}
