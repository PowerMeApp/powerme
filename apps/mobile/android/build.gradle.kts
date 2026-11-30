import com.android.build.api.dsl.LibraryExtension

allprojects {
    repositories {
        google()
        mavenCentral()
        maven { url = uri("https://jitpack.io") }
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

val legacyLibraryNamespaces = mapOf(
    "geolocator_android" to "com.baseflow.geolocator",
    "vietmap_flutter_gl" to "vn.vietmap.vietmapgl",
)

subprojects {
    // These pinned libraries skip their declared namespace under AGP 9's property check.
    legacyLibraryNamespaces[project.name]?.let { declaredNamespace ->
        pluginManager.withPlugin("com.android.library") {
            extensions.configure<LibraryExtension> {
                if (namespace.isNullOrBlank()) namespace = declaredNamespace
            }
        }
    }
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
