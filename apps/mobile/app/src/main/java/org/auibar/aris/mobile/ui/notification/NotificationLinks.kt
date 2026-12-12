package org.auibar.aris.mobile.ui.notification

import org.auibar.aris.mobile.ui.navigation.ArisRoutes

/** Web links carried by server notifications (metadata.link) → the matching app screen. */
object NotificationLinks {

    private val SUBMISSION = Regex("^/collecte/submissions/([0-9a-fA-F-]{36})(?:/(?:review|edit))?/?$")

    fun toRoute(link: String?): String? {
        val path = link?.substringBefore('?')?.trim() ?: return null
        SUBMISSION.find(path)?.let { return ArisRoutes.reviewDetail(it.groupValues[1]) }
        if (path == "/workflow" || path.startsWith("/workflow/")) return ArisRoutes.VALIDATION
        return null
    }
}
