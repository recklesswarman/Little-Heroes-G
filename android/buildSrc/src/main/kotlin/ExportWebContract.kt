import org.gradle.api.DefaultTask
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.CacheableTask
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.process.ExecOperations
import javax.inject.Inject

/** Runs scripts/android/export-contract.mjs, so web data and rules are never copied by hand. */
@CacheableTask
abstract class ExportWebContract @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    /** `data`, `fixtures` or `theme`. */
    @get:Input
    abstract val kind: Property<String>

    @get:InputFile
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val script: RegularFileProperty

    /** Web files the script reads. A change to any of them runs the export again. */
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val webSources: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun export() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        exec.exec {
            commandLine("node", script.get().asFile.path, kind.get(), out.path)
        }
    }
}
