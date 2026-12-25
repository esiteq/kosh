import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
export function android(repo: string, id: string, name: string) {
  const pkg = 'com.example.app' + id.replaceAll('-', '')
  const path = pkg.replaceAll('.', '/')
  const write = (file: string, value: string) => {
    const p = join(repo, file)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, value + '\n', { flag: 'wx' })
  }
  write(
    '.gitignore',
    '.gradle/\n.idea/\nlocal.properties\nbuild/\n*.iml\n*.jks\n*.keystore\n.env*',
  )
  write(
    'settings.gradle.kts',
    `pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); mavenCentral() }
}
rootProject.name = "${id}"
include(":app")`,
  )
  write(
    'build.gradle.kts',
    `plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}`,
  )
  write(
    'gradle.properties',
    'android.useAndroidX=true\nkotlin.code.style=official',
  )
  write(
    'app/build.gradle.kts',
    `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "${pkg}"
    compileSdk = 35
    defaultConfig {
        applicationId = "${pkg}"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
dependencies { testImplementation("junit:junit:4.13.2") }`,
  )
  write(
    'app/src/main/AndroidManifest.xml',
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name" android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN"/>
                <category android:name="android.intent.category.LAUNCHER"/>
            </intent-filter>
        </activity>
    </application>
</manifest>`,
  )
  const escaped = name
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/["'@?]/g, (c) => '\\' + c)
  write(
    'app/src/main/res/values/strings.xml',
    '<resources><string name="app_name" formatted="false">' +
      escaped +
      '</string></resources>',
  )
  write(
    'app/src/main/java/' + path + '/MainActivity.kt',
    `package ${pkg}

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.widget.TextView

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 24f
            setText(R.string.app_name)
        })
    }
}`,
  )
  write(
    'app/src/test/java/' + path + '/ProjectTest.kt',
    `package ${pkg}

import org.junit.Assert.assertTrue
import org.junit.Test

class ProjectTest {
    @Test fun launcherIsAnActivity() {
        assertTrue(android.app.Activity::class.java.isAssignableFrom(MainActivity::class.java))
    }
}`,
  )
}
