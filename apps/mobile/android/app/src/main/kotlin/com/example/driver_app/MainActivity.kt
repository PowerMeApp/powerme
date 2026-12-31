package com.example.driver_app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.math.BigDecimal

class MainActivity : FlutterActivity() {
    private var discoverySharingChannel: MethodChannel? = null
    private var stationMapsChannel: MethodChannel? = null
    private var vnpayCheckoutChannel: MethodChannel? = null
    private var invoicePdfChannel: MethodChannel? = null
    private var completionChannel: MethodChannel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel("charging_alerts_v1", "PowerMe · Sạc / Charging", NotificationManager.IMPORTANCE_HIGH),
            )
        }
        super.onCreate(savedInstanceState)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        completionChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger, "powerme/session_completion",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                val preferences = getSharedPreferences("powerme.session_completion", MODE_PRIVATE)
                val manager = getSystemService(NotificationManager::class.java)
                fun validId(value: String?) = value != null &&
                    Regex("[1-9][0-9]{0,18}").matches(value) && value.toLongOrNull() != null
                if (call.method == "pushSettings") {
                    val channelEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        manager.getNotificationChannel("charging_alerts_v1")?.importance?.let {
                            it != NotificationManager.IMPORTANCE_NONE
                        } ?: false
                    } else true
                    result.success(mapOf("enabled" to preferences.getBoolean("notifications_enabled", true),
                        "authorized" to (manager.areNotificationsEnabled() && channelEnabled)))
                } else if (call.method == "setPushEnabled") {
                    val enabled = call.arguments as? Boolean
                    if (enabled == null) result.error("invalid_input", "Invalid notification setting", null)
                    else if (preferences.edit().putBoolean("notifications_enabled", enabled).commit()) result.success(null)
                    else result.error("storage_unavailable", "Notification preferences unavailable", null)
                } else if (call.method == "openNotificationSettings") {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                                .putExtra(Settings.EXTRA_CHANNEL_ID, "charging_alerts_v1"))
                        } else {
                            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                        }
                        result.success(null)
                    } catch (_: ActivityNotFoundException) { result.error("unavailable", "Settings unavailable", null) }
                } else if (call.method == "claimNotice") {
                    val args = call.arguments as? Map<*, *>
                    val account = args?.get("account") as? String
                    val session = args?.get("session") as? String
                    val kind = args?.get("kind") as? String
                    val key = args?.get("key") as? String
                    val notice = args?.get("notice") as? String
                    val kinds = setOf("target_soc_reached", "charging_ended", "idle_grace_ending", "idle_fee_started")
                    fun validKey(value: String?) = value != null && value.length <= 100 &&
                        value.startsWith("$kind@") && Regex("[a-z_]+@[0-9TZ:.-]+").matches(value)
                    if (!validId(account) || !validId(session) || kind !in kinds || !validKey(key) || !validKey(notice)) {
                        result.error("invalid_id", "Invalid notification identity", null)
                    } else {
                        val primary = "notice/$account/$session/$key"
                        val alias = "notice/$account/$session/$notice"
                        if (preferences.getBoolean(primary, false) || preferences.getBoolean(alias, false)) {
                            if (preferences.edit().putBoolean(primary, true).putBoolean(alias, true).commit()) result.success(false)
                            else result.error("storage_unavailable", "Notification preferences unavailable", null)
                        } else {
                            val done = "done/$account/$session"
                            val remote = "push-completion/$account/$session"
                            val deliver = kind != "charging_ended" || preferences.getBoolean(remote, false) || !preferences.getBoolean(done, false)
                            val edit = preferences.edit().putBoolean(primary, true).putBoolean(alias, true)
                            if (kind == "charging_ended") edit.putBoolean(done, true).putBoolean(remote, true)
                            if (edit.commit()) result.success(deliver)
                            else result.error("storage_unavailable", "Notification preferences unavailable", null)
                        }
                    }
                } else if (call.method == "permissionOnce") {
                    if (preferences.getBoolean("permission_prompted", false)) result.success(false)
                    else if (preferences.edit().putBoolean("permission_prompted", true).commit()) result.success(true)
                    else result.error("storage_unavailable", "Notification preferences unavailable", null)
                } else if (call.method == "claim") {
                    val args = call.arguments as? Map<*, *>
                    val account = args?.get("account") as? String
                    val session = args?.get("session") as? String
                    if (!validId(account) || !validId(session)) {
                        result.error("invalid_id", "Invalid notification identity", null)
                    } else {
                        val key = "done/$account/$session"
                        val pushOnTray = manager.activeNotifications.any { it.tag == "session-$session" }
                        if (preferences.getBoolean(key, false) || pushOnTray) {
                            if (pushOnTray) preferences.edit().putBoolean(key, true).commit()
                            result.success(null)
                        } else {
                            val previous = preferences.getInt("next_id", 254000)
                            val id = if (previous >= Int.MAX_VALUE - 1) 254000 else previous + 1
                            if (preferences.edit().putBoolean(key, true).putInt("next_id", id).commit()) result.success(id)
                            else result.error("storage_unavailable", "Notification preferences unavailable", null)
                        }
                    }
                } else result.notImplemented()
            }
        }
        discoverySharingChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "powerme/discovery_sharing",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                val key = call.arguments as? String
                if (call.method != "read" && call.method != "accept") {
                    result.notImplemented()
                } else if (key == null || !key.startsWith("discovery_sharing_v1/") ||
                    key.length <= 21 || key.length > 1024
                ) {
                    result.success(false)
                } else {
                    val preferences = getSharedPreferences("powerme.discovery", MODE_PRIVATE)
                    result.success(if (call.method == "read") {
                        preferences.getBoolean(key, false)
                    } else {
                        preferences.edit().putBoolean(key, true).commit()
                    })
                }
            }
        }
        stationMapsChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "powerme/station_maps",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                if (call.method != "openDestination") {
                    result.notImplemented()
                } else {
                    val args = call.arguments as? Map<*, *>
                    val latitude = args?.get("latitude") as? Double
                    val longitude = args?.get("longitude") as? Double
                    result.success(openStationMap(latitude, longitude))
                }
            }
        }
        invoicePdfChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "powerme/invoice_pdf",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                if (call.method == "openInvoice") {
                    result.success(openInvoicePdf(call.arguments as? Map<*, *>))
                } else {
                    result.notImplemented()
                }
            }
        }
        vnpayCheckoutChannel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "powerme/vnpay_checkout",
        ).also { channel ->
            channel.setMethodCallHandler { call, result ->
                if (call.method == "openCheckout") {
                    result.success(openVnpayCheckout(call.arguments as? String))
                } else {
                    result.notImplemented()
                }
            }
        }
    }

    private fun openInvoicePdf(args: Map<*, *>?): Boolean {
        val arguments = args ?: return false
        val raw = arguments["url"] as? String ?: return false
        val origin = arguments["expectedOrigin"] as? String ?: return false
        val expiresAt = (arguments["expiresAt"] as? Number)?.toLong() ?: return false
        if (expiresAt <= System.currentTimeMillis() || raw.length > 1024 ||
            !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
        ) return false
        val originPattern = Regex("https?://(?:[A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(?::[0-9]{1,5})?")
        val linkPattern = Regex("https?://(?:[A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(?::[0-9]{1,5})?/api/driver/v1/billing/e-invoices/file\\?t=[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}")
        if (!originPattern.matches(origin) || !linkPattern.matches(raw)) return false
        val base = Uri.parse(origin)
        val uri = Uri.parse(raw)
        fun port(value: Uri): Int = if (value.port == -1) {
            if (value.scheme == "https") 443 else 80
        } else value.port
        if (base.host.isNullOrEmpty() || base.userInfo != null ||
            !base.encodedPath.isNullOrEmpty() || base.query != null || base.fragment != null ||
            uri.scheme != base.scheme || !uri.host.equals(base.host, ignoreCase = true) ||
            port(uri) != port(base) || port(uri) !in 1..65535 || uri.userInfo != null ||
            uri.fragment != null || uri.encodedPath != "/api/driver/v1/billing/e-invoices/file" ||
            (uri.encodedQuery?.length ?: 0) > 514
        ) return false
        val debug = applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
        if (uri.scheme != "https" && !(uri.scheme == "http" && debug &&
            uri.host in setOf("localhost", "127.0.0.1", "10.0.2.2"))
        ) return false
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        completionChannel?.setMethodCallHandler(null)
        completionChannel = null
        discoverySharingChannel?.setMethodCallHandler(null)
        discoverySharingChannel = null
        stationMapsChannel?.setMethodCallHandler(null)
        stationMapsChannel = null
        vnpayCheckoutChannel?.setMethodCallHandler(null)
        vnpayCheckoutChannel = null
        invoicePdfChannel?.setMethodCallHandler(null)
        invoicePdfChannel = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    private fun openVnpayCheckout(url: String?): Boolean {
        if (url == null) return false
        val uri = Uri.parse(url)
        if (uri.scheme != "https" || uri.host != "sandbox.vnpayment.vn" ||
            uri.userInfo != null || uri.port !in listOf(-1, 443) ||
            uri.encodedPath != "/paymentv2/vpcpay.html" || uri.query.isNullOrEmpty() ||
            uri.fragment != null
        ) return false

        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    private fun openStationMap(latitude: Double?, longitude: Double?): Boolean {
        if (latitude == null || !latitude.isFinite() || latitude !in -90.0..90.0 ||
            longitude == null || !longitude.isFinite() || longitude !in -180.0..180.0
        ) return false

        val lat = BigDecimal.valueOf(latitude).toPlainString()
        val lng = BigDecimal.valueOf(longitude).toPlainString()
        val destination = Uri.Builder()
            .scheme("https")
            .authority("www.google.com")
            .path("/maps/dir/")
            .appendQueryParameter("api", "1")
            .appendQueryParameter("destination", "$lat,$lng")
            .appendQueryParameter("travelmode", "driving")
            .build()
        val intent = Intent(Intent.ACTION_VIEW, destination).addCategory(Intent.CATEGORY_BROWSABLE)
        return try {
            try {
                startActivity(intent.setPackage("com.google.android.apps.maps"))
            } catch (_: ActivityNotFoundException) {
                startActivity(intent.setPackage(null))
            }
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }
}
