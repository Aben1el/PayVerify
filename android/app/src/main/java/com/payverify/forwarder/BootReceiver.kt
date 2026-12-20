package com.payverify.forwarder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.payverify.forwarder.data.SettingsStore
import com.payverify.forwarder.worker.SmsUploadWorker

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val settings = SettingsStore(context)
        if (settings.serviceEnabled && settings.isConfigured()) {
            ForwarderService.start(context)
            SmsUploadWorker.enqueue(context)
        }
    }
}
