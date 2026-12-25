package com.payverify.forwarder

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.provider.Telephony
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.payverify.forwarder.data.AppDatabase
import com.payverify.forwarder.data.SettingsStore
import com.payverify.forwarder.data.SmsEntity
import com.payverify.forwarder.data.SyncStatus
import com.payverify.forwarder.network.PairRequest
import com.payverify.forwarder.network.PayVerifyApi
import com.payverify.forwarder.worker.SmsUploadWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

private fun parseApiError(errorBody: String?, fallback: String): String {
    if (errorBody.isNullOrBlank()) return fallback
    return try {
        JSONObject(errorBody).optString("error").takeIf { it.isNotBlank() } ?: fallback
    } catch (_: Exception) {
        fallback
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val settings = SettingsStore(this)
        if (settings.serviceEnabled && settings.isConfigured()) {
            try {
                ForwarderService.start(this)
            } catch (_: Exception) {
                // Keep app open even if OS defers foreground service launch
            }
        }
        setContent {
            MaterialTheme {
                PayVerifyForwarderApp()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PayVerifyForwarderApp() {
    val context = LocalContext.current
    val settings = remember { SettingsStore(context) }
    val dao = remember { AppDatabase.getInstance(context).smsDao() }
    val recentSms by dao.observeRecent().collectAsStateWithLifecycle(initialValue = emptyList())

    var selectedTab by remember {
        mutableIntStateOf(if (settings.isConfigured()) 0 else 1)
    }

    val requiredPermissions = remember {
        buildList {
            add(Manifest.permission.RECEIVE_SMS)
            add(Manifest.permission.READ_SMS)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }.toTypedArray()
    }

    var hasSmsPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECEIVE_SMS
            ) == PackageManager.PERMISSION_GRANTED
        )
    }

    val permLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        hasSmsPermission = grants[Manifest.permission.RECEIVE_SMS] == true
    }

    LaunchedEffect(Unit) {
        if (!hasSmsPermission) {
            permLauncher.launch(requiredPermissions)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(title = { Text("PayVerify SMS Forwarder") })
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Filled.Sms, contentDescription = "Status & SMS") },
                    label = { Text("Status & SMS") }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Filled.Settings, contentDescription = "Setup") },
                    label = { Text("Setup") }
                )
            }
        }
    ) { padding ->
        if (selectedTab == 0) {
            DashboardScreen(
                modifier = Modifier.padding(padding),
                context = context,
                settings = settings,
                hasSmsPermission = hasSmsPermission,
                recentSms = recentSms,
                onRequestPermissions = { permLauncher.launch(requiredPermissions) },
                onOpenSetup = { selectedTab = 1 }
            )
        } else {
            SetupScreen(
                modifier = Modifier.padding(padding),
                context = context,
                settings = settings,
                onSaved = { selectedTab = 0 }
            )
        }
    }
}

@Composable
fun DashboardScreen(
    modifier: Modifier,
    context: Context,
    settings: SettingsStore,
    hasSmsPermission: Boolean,
    recentSms: List<SmsEntity>,
    onRequestPermissions: () -> Unit,
    onOpenSetup: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val dao = remember { AppDatabase.getInstance(context).smsDao() }
    var serviceEnabled by remember { mutableStateOf(settings.serviceEnabled) }
    var feedback by remember { mutableStateOf<String?>(null) }
    var txnQuery by remember { mutableStateOf("") }
    var txnResult by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

    val pm = remember { context.getSystemService(Context.POWER_SERVICE) as PowerManager }
    val lifecycleOwner = LocalLifecycleOwner.current
    var ignoringBattery by remember {
        mutableStateOf(pm.isIgnoringBatteryOptimizations(context.packageName))
    }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                ignoringBattery = pm.isIgnoringBatteryOptimizations(context.packageName)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LazyColumn(
        modifier = modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(
                        text = if (settings.isConfigured()) settings.lastStatus else "Not configured yet",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (settings.projectName.isNotBlank() || settings.receiverLabel.isNotBlank()) {
                        val sub = listOf(settings.projectName, settings.receiverLabel)
                            .filter { it.isNotBlank() }
                            .joinToString(" · ")
                        Text(sub, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                    }
                    val hbText = if (settings.lastHeartbeatAt > 0L) {
                        "Last heartbeat: ${DateFormat.getDateTimeInstance().format(Date(settings.lastHeartbeatAt))}"
                    } else {
                        "No heartbeat recorded yet"
                    }
                    Text(hbText, style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Foreground service")
                        Switch(
                            checked = serviceEnabled,
                            onCheckedChange = { enabled ->
                                serviceEnabled = enabled
                                settings.serviceEnabled = enabled
                                if (enabled && settings.isConfigured()) {
                                    ForwarderService.start(context)
                                } else {
                                    ForwarderService.stop(context)
                                }
                            }
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                if (!settings.isConfigured()) {
                                    onOpenSetup()
                                    return@Button
                                }
                                scope.launch {
                                    dao.requeueFailed()
                                    SmsUploadWorker.enqueue(context)
                                    feedback = "Queued pending & failed SMS for upload."
                                }
                            }
                        ) {
                            Text("Sync Now")
                        }
                        OutlinedButton(
                            onClick = {
                                if (ContextCompat.checkSelfPermission(
                                        context,
                                        Manifest.permission.READ_SMS
                                    ) != PackageManager.PERMISSION_GRANTED
                                ) {
                                    onRequestPermissions()
                                    return@OutlinedButton
                                }
                                scope.launch {
                                    val count = backfillRecentSms(context, settings)
                                    if (count > 0) SmsUploadWorker.enqueue(context)
                                    feedback = "Scanned inbox: queued $count matching SMS."
                                }
                            }
                        ) {
                            Text("Backfill Inbox")
                        }
                    }
                    feedback?.let {
                        Spacer(Modifier.height(8.dp))
                        Text(it, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }

        item {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text("Check exact transaction number", fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = txnQuery,
                        onValueChange = { txnQuery = it },
                        label = { Text("e.g. DLH8PHHON2 or FT26001ABCDE") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(
                        onClick = {
                            val code = txnQuery.replace(Regex("\\s+"), "").uppercase()
                            if (code.length < 6) {
                                txnResult = false to "Enter a valid transaction number (at least 6 characters)."
                                return@Button
                            }
                            val match = recentSms.firstOrNull { sms ->
                                sms.body.replace(Regex("\\s+"), "").uppercase().contains(code) ||
                                    (sms.serverSummary ?: "").uppercase().contains(code)
                            }
                            txnResult = if (match == null) {
                                false to "Not found in recent SMS yet. Wait a moment or tap Backfill Inbox."
                            } else if (match.status == SyncStatus.SENT) {
                                true to "Found & sent to PayVerify (${match.sender}). ${match.serverSummary ?: ""}".trim()
                            } else if (match.status == SyncStatus.PENDING) {
                                true to "Found on phone (waiting to upload). Tap Sync Now."
                            } else {
                                false to "Found on phone, but upload failed: ${match.lastError ?: "unknown error"}."
                            }
                        }
                    ) {
                        Text("Check SMS")
                    }
                    txnResult?.let { (ok, msg) ->
                        Text(
                            msg,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (ok) Color(0xFF0B7A53) else Color(0xFFB42318),
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }

        if (!hasSmsPermission || !ignoringBattery) {
            item {
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.secondaryContainer
                    ),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text("Permissions needed", fontWeight = FontWeight.SemiBold)
                        if (!hasSmsPermission) {
                            Button(onClick = onRequestPermissions) {
                                Text("Grant SMS & Notification Permissions")
                            }
                        }
                        if (!ignoringBattery) {
                            OutlinedButton(
                                onClick = {
                                    val intent = Intent(
                                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                        Uri.parse("package:${context.packageName}")
                                    )
                                    context.startActivity(intent)
                                }
                            ) {
                                Text("Disable Battery Optimization")
                            }
                        }
                    }
                }
            }
        }

        item {
            Text(
                "Recent Forwarded SMS (${recentSms.size})",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )
        }

        if (recentSms.isEmpty()) {
            item {
                Text(
                    "No matching SMS queued yet. Filters: ${settings.senderFilters.ifBlank { "All senders" }}",
                    style = MaterialTheme.typography.bodyMedium
                )
            }
        } else {
            items(recentSms, key = { it.id }) { sms ->
                SmsRow(sms)
            }
        }
    }
}

@Composable
fun SmsRow(sms: SmsEntity) {
    val badgeColor = when (sms.status) {
        SyncStatus.SENT -> Color(0xFF0B7A53)
        SyncStatus.FAILED -> Color(0xFFB42318)
        else -> Color(0xFFB54708)
    }
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(12.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(sms.sender, fontWeight = FontWeight.SemiBold)
                AssistChip(
                    onClick = {},
                    label = { Text(sms.status, color = badgeColor) }
                )
            }
            Text(
                DateFormat.getDateTimeInstance().format(Date(sms.timestamp)),
                style = MaterialTheme.typography.labelSmall
            )
            Spacer(Modifier.height(4.dp))
            Text(sms.body, style = MaterialTheme.typography.bodySmall, maxLines = 3)
            val detail = sms.lastError ?: sms.serverSummary
            if (!detail.isNullOrBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(detail, style = MaterialTheme.typography.labelSmall, color = badgeColor)
            }
        }
    }
}

@Composable
fun SetupScreen(
    modifier: Modifier,
    context: Context,
    settings: SettingsStore,
    onSaved: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    var serverUrl by remember { mutableStateOf(settings.serverUrl) }
    var pairingCode by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf(Build.MODEL ?: "Shop Android") }
    var deviceKey by remember { mutableStateOf(settings.deviceKey) }
    var senderFilters by remember { mutableStateOf(settings.senderFilters) }
    var revealKey by remember { mutableStateOf(false) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var testing by remember { mutableStateOf(false) }
    var pairing by remember { mutableStateOf(false) }
    val thisDeviceId = remember { settings.deviceId }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            "Connect to PayVerify Server",
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold
        )
        OutlinedTextField(
            value = serverUrl,
            onValueChange = { serverUrl = it },
            label = { Text("Server URL (e.g. https://your-app.run.app)") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text("This Phone's Device ID", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                Text(thisDeviceId, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium)
                Text(
                    "Paste this ID into Authorized Android Device IDs on your project if you want to lock access to this phone.",
                    style = MaterialTheme.typography.bodySmall
                )
                OutlinedButton(
                    onClick = {
                        clipboard.setText(AnnotatedString(thisDeviceId))
                        statusMessage = "Copied Device ID: $thisDeviceId"
                    }
                ) {
                    Text("Copy Device ID")
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Option 1: Pair with Project Code (Recommended)", fontWeight = FontWeight.SemiBold)
                OutlinedTextField(
                    value = pairingCode,
                    onValueChange = { pairingCode = it.uppercase() },
                    label = { Text("Pairing Code (PV-ANDR-...)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = deviceName,
                    onValueChange = { deviceName = it },
                    label = { Text("Phone Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    enabled = !pairing,
                    onClick = {
                        val normalized = SettingsStore.normalizeUrl(serverUrl)
                        if (normalized.isBlank() || pairingCode.isBlank()) {
                            statusMessage = "Enter Server URL and Pairing Code first."
                            return@Button
                        }
                        pairing = true
                        statusMessage = "Pairing phone..."
                        scope.launch {
                            statusMessage = try {
                                val res = withContext(Dispatchers.IO) {
                                    PayVerifyApi.create(normalized).pair(
                                        PairRequest(
                                            pairing_code = pairingCode.trim(),
                                            device_id = thisDeviceId,
                                            device_name = deviceName.trim().ifBlank { "Shop Android" }
                                        )
                                    )
                                }
                                val body = res.body()
                                if (res.isSuccessful && body?.ok == true && !body.device_key.isNullOrBlank()) {
                                    settings.serverUrl = normalized
                                    settings.deviceKey = body.device_key
                                    settings.projectName = body.project_name ?: body.merchant_name ?: ""
                                    settings.receiverLabel = listOfNotNull(body.telebirr_phone, body.telebirr_name)
                                        .filter { it.isNotBlank() }
                                        .joinToString(" · ")
                                    settings.senderFilters = senderFilters
                                    settings.lastHeartbeatAt = System.currentTimeMillis()
                                    settings.lastStatus = "Connected"
                                    deviceKey = body.device_key
                                    if (settings.serviceEnabled) {
                                        try {
                                            ForwarderService.start(context)
                                        } catch (_: Exception) {}
                                        SmsUploadWorker.enqueue(context)
                                    }
                                    "Paired to ${settings.projectName.ifBlank { "PayVerify" }}!"
                                } else {
                                    val msg = parseApiError(
                                        res.errorBody()?.string(),
                                        "check pairing code, approval status, or Device ID allowlist"
                                    )
                                    "Pairing failed: HTTP ${res.code()} ($msg)"
                                }
                            } catch (e: Exception) {
                                "Pairing error: ${e.message}"
                            }
                            pairing = false
                        }
                    }
                ) {
                    Text(if (pairing) "Pairing..." else "Pair Phone")
                }
            }
        }

        Text("Option 2: Direct Device Key", fontWeight = FontWeight.SemiBold)
        OutlinedTextField(
            value = deviceKey,
            onValueChange = { deviceKey = it },
            label = { Text("Device Key (dk_...)") },
            singleLine = true,
            visualTransformation = if (revealKey) VisualTransformation.None else PasswordVisualTransformation(),
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedButton(onClick = { revealKey = !revealKey }) {
            Text(if (revealKey) "Hide Device Key" else "Show Device Key")
        }
        OutlinedTextField(
            value = senderFilters,
            onValueChange = { senderFilters = it },
            label = { Text("Allowed Sender IDs (comma-separated, e.g. 127,CBE)") },
            supportingText = { Text("Leave blank to forward all incoming SMS.") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                enabled = !testing,
                onClick = {
                    val normalized = SettingsStore.normalizeUrl(serverUrl)
                    if (normalized.isBlank() || deviceKey.isBlank()) {
                        statusMessage = "Enter Server URL and Device Key (or pair with code) first."
                        return@OutlinedButton
                    }
                    testing = true
                    statusMessage = "Testing connection..."
                    scope.launch {
                        statusMessage = try {
                            val res = withContext(Dispatchers.IO) {
                                PayVerifyApi.create(normalized).heartbeat(deviceKey.trim(), thisDeviceId)
                            }
                            val hb = res.body()
                            if (res.isSuccessful && hb?.ok == true) {
                                settings.lastHeartbeatAt = System.currentTimeMillis()
                                settings.lastStatus = "Connected"
                                hb.project?.name?.let { settings.projectName = it }
                                val label = listOfNotNull(hb.merchant?.telebirr_phone, hb.merchant?.telebirr_name)
                                    .filter { it.isNotBlank() }
                                    .joinToString(" · ")
                                if (label.isNotBlank()) settings.receiverLabel = label
                                "Connected! Server heartbeat succeeded."
                            } else {
                                val msg = parseApiError(
                                    res.errorBody()?.string(),
                                    "check Device Key or Device ID allowlist"
                                )
                                "Failed: HTTP ${res.code()} ($msg)"
                            }
                        } catch (e: Exception) {
                            "Connection error: ${e.message}"
                        }
                        testing = false
                    }
                }
            ) {
                Text("Test Connection")
            }

            Button(
                onClick = {
                    settings.serverUrl = serverUrl
                    settings.deviceKey = deviceKey
                    settings.senderFilters = senderFilters
                    if (settings.serviceEnabled && settings.isConfigured()) {
                        ForwarderService.start(context)
                        SmsUploadWorker.enqueue(context)
                    }
                    onSaved()
                }
            ) {
                Text("Save & Continue")
            }
        }

        statusMessage?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

suspend fun backfillRecentSms(context: Context, settings: SettingsStore): Int =
    withContext(Dispatchers.IO) {
        val dao = AppDatabase.getInstance(context).smsDao()
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        var added = 0
        val cursor = context.contentResolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
            "${Telephony.Sms.DATE} >= ?",
            arrayOf(cutoff.toString()),
            "${Telephony.Sms.DATE} DESC"
        )
        cursor?.use { c ->
            val addrIdx = c.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
            val bodyIdx = c.getColumnIndexOrThrow(Telephony.Sms.BODY)
            val dateIdx = c.getColumnIndexOrThrow(Telephony.Sms.DATE)
            while (c.moveToNext()) {
                val sender = c.getString(addrIdx) ?: continue
                val body = c.getString(bodyIdx) ?: continue
                val ts = c.getLong(dateIdx)
                if (!settings.matchesSender(sender)) continue
                val key = SettingsStore.dedupeHash(sender, ts, body.trim())
                if (dao.insertIgnore(
                        SmsEntity(
                            dedupeKey = key,
                            sender = sender,
                            body = body.trim(),
                            timestamp = ts
                        )
                    ) > 0
                ) {
                    added++
                }
            }
        }
        added
    }
