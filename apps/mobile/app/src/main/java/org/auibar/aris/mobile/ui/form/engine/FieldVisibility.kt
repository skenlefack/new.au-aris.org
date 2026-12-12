package org.auibar.aris.mobile.ui.form.engine

import org.auibar.aris.mobile.ui.form.model.FieldCondition
import org.auibar.aris.mobile.ui.form.model.FormField

/** Whether a field is shown — the same rule decides what is rendered and what is checked (web FormRenderer). */
object FieldVisibility {

    fun isVisible(field: FormField, values: Map<String, String>): Boolean =
        !field.hidden && conditionsMet(field.conditions, field.conditionLogic, values)

    fun conditionsMet(
        conditions: List<FieldCondition>,
        logic: String,
        values: Map<String, String>,
    ): Boolean {
        if (conditions.isEmpty()) return true
        val results = conditions.map { cond ->
            val fieldValue = values[cond.field].orEmpty()
            val condResult = when (cond.operator) {
                "equals" -> fieldValue == cond.value
                "notEquals" -> fieldValue != cond.value
                "contains" -> fieldValue.contains(cond.value ?: "", ignoreCase = true)
                "isEmpty" -> fieldValue.isBlank()
                "isNotEmpty" -> fieldValue.isNotBlank()
                "greaterThan" -> (fieldValue.toDoubleOrNull() ?: 0.0) > (cond.value?.toDoubleOrNull() ?: 0.0)
                "lessThan" -> (fieldValue.toDoubleOrNull() ?: 0.0) < (cond.value?.toDoubleOrNull() ?: 0.0)
                "in" -> cond.value?.split(",")?.map { it.trim() }?.contains(fieldValue) ?: false
                "isTrue" -> fieldValue == "true"
                "isFalse" -> fieldValue != "true"
                "startsWith" -> fieldValue.startsWith(cond.value ?: "", ignoreCase = true)
                "endsWith" -> fieldValue.endsWith(cond.value ?: "", ignoreCase = true)
                else -> true
            }
            // Invert for "hide" action
            when (cond.action) {
                "hide" -> !condResult
                "show" -> condResult
                else -> condResult
            }
        }
        return if (logic == "any") results.any { it } else results.all { it }
    }
}
