package org.auibar.aris.mobile.data.cache

import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import org.auibar.aris.mobile.data.local.dao.RefDataCacheDao
import org.auibar.aris.mobile.data.local.entity.RefDataCacheEntity
import org.auibar.aris.mobile.ui.form.engine.AdminLevelConfig

/**
 * A country's admin levels (names + active flag, e.g. Burundi: Province, Commune, Zone, Colline)
 * kept in the ref data cache so the admin-location field shows the right levels offline.
 */
object AdminLevelStore {
    private val json = Json { ignoreUnknownKeys = true }
    private val namesSerializer = MapSerializer(String.serializer(), String.serializer())

    private fun cacheType(countryCode: String) = "admin-levels:$countryCode"

    suspend fun save(dao: RefDataCacheDao, countryCode: String, levels: List<AdminLevelConfig>) {
        dao.deleteByType(cacheType(countryCode))
        dao.upsertAll(levels.map { l ->
            RefDataCacheEntity(
                type = cacheType(countryCode), itemId = l.level.toString(),
                label = json.encodeToString(namesSerializer, l.names),
                parentId = if (l.isActive) "active" else "inactive", sortOrder = l.level,
            )
        })
    }

    /** Null when this country's levels were never saved on the phone. */
    suspend fun load(dao: RefDataCacheDao, countryCode: String): List<AdminLevelConfig>? =
        dao.getByType(cacheType(countryCode)).mapNotNull { c ->
            val level = c.itemId.toIntOrNull() ?: return@mapNotNull null
            val names = try { json.decodeFromString(namesSerializer, c.label) } catch (_: Exception) { emptyMap() }
            AdminLevelConfig(level, names, isActive = c.parentId != "inactive")
        }.takeIf { it.isNotEmpty() }
}
