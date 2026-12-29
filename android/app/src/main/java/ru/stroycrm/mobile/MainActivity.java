package ru.stroycrm.mobile;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {

    // версия установленной сборки — синхронизировать с build.gradle
    // и с server/data/app-version.json при каждой новой сборке
    static final int LOCAL_VERSION_CODE = 5;
    static final String VERSION_URL = "https://stroycrm-pro.ru/api/app/version";
    private static final int REQ_UNKNOWN_SOURCES = 47;

    private File pendingApk;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // проверка обновления в фоне: не блокирует запуск приложения
        new Thread(this::checkForUpdate).start();
    }

    private void checkForUpdate() {
        try {
            HttpURLConnection con = (HttpURLConnection) new URL(VERSION_URL).openConnection();
            con.setConnectTimeout(8000);
            con.setReadTimeout(8000);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try (InputStream in = con.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            }
            JSONObject j = new JSONObject(new String(bos.toByteArray(), StandardCharsets.UTF_8));
            int remote = j.optInt("versionCode", 0);
            String remoteName = j.optString("versionName", "");
            String apkUrl = j.optString("apkUrl", "/stroycrm.apk");
            if (remote > LOCAL_VERSION_CODE) {
                runOnUiThread(() -> offerUpdate(remoteName, apkUrl));
            }
        } catch (Exception e) {
            // сервер недоступен или ответ нечитаем — молча работаем дальше
        }
    }

    private void offerUpdate(String versionName, String apkUrl) {
        new AlertDialog.Builder(this)
            .setTitle("Доступно обновление")
            .setMessage("Вышла новая версия СтройCRM" + (versionName.isEmpty() ? "" : " " + versionName) + ". Обновить сейчас?")
            .setPositiveButton("Обновить", (d, w) -> downloadAndUpdate(apkUrl))
            .setNegativeButton("Не сейчас", null)
            .show();
    }

    private void downloadAndUpdate(String apkUrl) {
        new Thread(() -> {
            try {
                String full = apkUrl.startsWith("http") ? apkUrl : "https://stroycrm-pro.ru" + apkUrl;
                HttpURLConnection con = (HttpURLConnection) new URL(full).openConnection();
                con.setConnectTimeout(15000);
                con.setReadTimeout(120000);
                File out = new File(getExternalFilesDir(null), "update.apk");
                try (InputStream in = con.getInputStream();
                     FileOutputStream fos = new FileOutputStream(out)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
                }
                pendingApk = out;
                runOnUiThread(this::installPendingApk);
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this,
                    "Не удалось скачать обновление: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }).start();
    }

    private void installPendingApk() {
        if (pendingApk == null || !pendingApk.exists()) return;
        // Android 8+: нужно разрешение на установку из неизвестных источников
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getPackageName()));
            try {
                startActivityForResult(s, REQ_UNKNOWN_SOURCES);
            } catch (ActivityNotFoundException e) {
                installNow();
            }
            return;
        }
        installNow();
    }

    private void installNow() {
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", pendingApk);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.setFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "Не удалось открыть установщик", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_UNKNOWN_SOURCES && pendingApk != null) installNow();
    }
}