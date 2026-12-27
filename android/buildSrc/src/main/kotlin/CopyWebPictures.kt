import org.gradle.api.DefaultTask
import org.gradle.api.file.ConfigurableFileTree
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.FileSystemOperations
import org.gradle.api.tasks.CacheableTask
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import javax.inject.Inject

/** Puts the web app's own pictures in the Android app, under `web/`, so none are copied by hand. */
@CacheableTask
abstract class CopyWebPictures @Inject constructor(private val files: FileSystemOperations) : DefaultTask() {
    /** A tree rooted at the web's `public` folder, so a picture keeps its web path. */
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val pictures: ConfigurableFileTree

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        files.sync {
            from(pictures)
            into(outputDir.dir("web"))
        }
    }
}
