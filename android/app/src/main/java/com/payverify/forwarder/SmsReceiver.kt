package com.payverify.forwarder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import com.payverify.forwarder.data.AppDatabase
import com.payverify.forwarder.data.SettingsStore
import com.payverify.forwarder.data.SmsEntity
import com.payverify.forwarder.worker.SmsUploadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        val settings = SettingsStore(context)
        if (!settings.serviceEnabled) return

        // Group multipart SMS PDUs by sender so long messages stay intact
        val grouped = linkedMapOf<String, Pair<Long, StringBuilder>>()
        for (msg in messages) {
            val sender = msg.displayOriginatingAddress ?: msg.originatingAddress ?: "unknown"
            val ts = msg.timestampMillis
            val part = msg.displayMessageBody ?: msg.messageBody ?: ""
            val entry = grouped[sender]
            if (entry == null) {
                grouped[sender] = ts to StringBuilder(part)
            } else {
                entry.second.append(part)
            }
        }

        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val dao = AppDatabase.getInstance(context).smsDao()
                var added = false
                for ((sender, pair) in grouped) {
                    val (timestamp, bodyBuilder) = pair
                    val body = bodyBuilder.toString().trim()
                    if (body.isEmpty()) continue
                    if (!settings.matchesSender(sender)) continue

                    val key = SettingsStore.dedupeHash(sender, timestamp, body)
                    val inserted = dao.insertIgnore(
                        SmsEntity(
                            dedupeKey = key,
                            sender = sender,
                            body = body,
                            timestamp = timestamp
                        )
                    )
                    if (inserted > 0) added = true
                }
                if (added) {
                    SmsUploadWorker.enqueue(context)
                }
            } finally {
                pendingResult.finish()
            }
        }
    }
}
