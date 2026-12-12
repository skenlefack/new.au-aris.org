package org.auibar.aris.mobile.data.remote.dto

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
data class ConflictResolutionBody(
    val resolution: String, // KEEP_SERVER, KEEP_CLIENT, MERGE
    val mergedData: JsonObject? = null,
)

@Serializable
data class SubmissionUpdateBody(
    val data: JsonObject,
)

@Serializable
data class SubmissionListItemDto(
    val id: String,
    val tenantId: String = "",
    val campaignId: String = "",
    val templateId: String? = null,
    val status: String = "SUBMITTED",
    val data: JsonObject? = null,
    val version: Int = 1,
    val createdBy: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",
    val conflictStatus: String? = null,
    val conflictClientData: JsonObject? = null,
    val conflictClientVersion: Int? = null,
    val conflictDetectedAt: String? = null,
    val conflictResolvedAt: String? = null,
)

@Serializable
data class FormExtensionDto(
    val id: String,
    val baseFormId: String,
    val campaignId: String,
    val level: String = "",
    val tenantId: String = "",
    val version: Int = 1,
    val status: String = "PUBLISHED",
    val updatedAt: String = "",
)
