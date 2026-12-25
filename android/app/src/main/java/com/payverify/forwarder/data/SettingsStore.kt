package com.payverify.forwarder.data

import android.content.Context
import java.security.MessageDigest
import java.util.UUID

class SettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(
        "payverify_settings",
        Context.MODE_PRIVATE
    )

    val deviceId: String
        get() {
            val existing = prefs.getString("device_id", null)
            if (!existing.isNullOrBlank()) return existing
            val generated = "pv-dev-${UUID.randomUUID().toString().replace("-", "").take(12)}"
            prefs.edit().putString("device_id", generated).apply()
            return generated
        }

    var serverUrl: String
        get() = prefs.getString("server_url", "") ?: ""
        set(value) = prefs.edit().putString("server_url", normalizeUrl(value)).apply()

    var deviceKey: String
        get() = prefs.getString("device_key", "") ?: ""
        set(value) = prefs.edit().putString("device_key", value.trim()).apply()

    var projectName: String
        get() = prefs.getString("project_name", "") ?: ""
        set(value) = prefs.edit().putString("project_name", value.trim()).apply()

    var receiverLabel: String
        get() = prefs.getString("receiver_label", "") ?: ""
        set(value) = prefs.edit().putString("receiver_label", value.trim()).apply()

    var senderFilters: String
        get() = prefs.getString("sender_filters", "127,CBE") ?: "127,CBE"
        set(value) = prefs.edit().putString("sender_filters", value.trim()).apply()

    var serviceEnabled: Boolean
        get() = prefs.getBoolean("service_enabled", true)
        set(value) = prefs.edit().putBoolean("service_enabled", value).apply()

    var lastHeartbeatAt: Long
        get() = prefs.getLong("last_heartbeat_at", 0L)
        set(value) = prefs.edit().putLong("last_heartbeat_at", value).apply()

    var lastStatus: String
        get() = prefs.getString("last_status", "Not tested") ?: "Not tested"
        set(value) = prefs.edit().putString("last_status", value).apply()

    fun isConfigured(): Boolean = serverUrl.isNotBlank() && deviceKey.isNotBlank()

    fun matchesSender(sender: String): Boolean {
        val tokens = senderFilters.split(",")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return true
        val normalized = sender.trim()
        return tokens.any { token ->
            normalized.equals(token, ignoreCase = true) ||
                normalized.contains(token, ignoreCase = true)
        }
    }

    companion object {
        fun normalizeUrl(raw: String): String {
            var trimmed = raw.trim()
                .trimEnd('/')
                .replace(Regex("/api(/v1)?$", RegexOption.IGNORE_CASE), "")
                .trimEnd('/')
            if (trimmed.isEmpty()) return ""
            if (!trimmed.startsWith("http://", ignoreCase = true) &&
                !trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed = "https://$trimmed"
            }
            return "$trimmed/"
        }

        fun dedupeHash(sender: String, timestamp: Long, body: String): String {
            val input = "$sender|$timestamp|$body"
            val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray())
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
