package org.auibar.aris.mobile.data.remote.dto

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * Body of POST /api/v1/collecte/submissions — the endpoint the web submit page uses.
 * Mirrors CreateSubmissionSchema in services/collecte/src/schemas/submission.schema.ts.
 */
@Serializable
data class CreateSubmissionBody(
    val campaignId: String,
    val data: JsonObject,
    /** 8-64 chars [A-Za-z0-9_-]; the server returns the saved fiche instead of a copy when it sees it again. */
    val clientKey: String,
    val deviceId: String? = null,
    val gpsLat: Double? = null,
    val gpsLng: Double? = null,
    val gpsAccuracy: Double? = null,
    /** ISO-8601 date-time. */
    val offlineCreatedAt: String? = null,
    val duplicateOverride: DuplicateOverride? = null,
)

@Serializable
data class DuplicateOverride(
    /** 5-500 chars. */
    val reason: String,
)
