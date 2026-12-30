package com.littleheroes.core.testing

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteractionsProvider
import androidx.compose.ui.text.TextLayoutResult

private val anything = SemanticsMatcher("anything") { true }

/**
 * Fails when something on the screen right now doesn't fit: a word broken into pieces, text or a
 * control cut off at a side, or a control smaller than 48 dp. What is scrolled out of sight is left
 * alone, so call it after each scroll that brings something new. [mayBeShortened] names the starts
 * of summaries that are meant to end in "…".
 */
fun SemanticsNodeInteractionsProvider.assertFits(page: String, mayBeShortened: List<String> = emptyList()) {
    val faults = linkedSetOf<String>()
    for (node in onAllNodes(anything, useUnmergedTree = true).fetchSemanticsNodes()) {
        val results = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        val layout = results.firstOrNull() ?: continue
        // The hint in an empty field may be longer than the field.
        if (node.isInAField()) continue
        val text = layout.layoutInput.text.text
        for (line in 1 until layout.lineCount) {
            val at = layout.getLineStart(line)
            if (at in 1 until text.length && text[at - 1].isLetterOrDigit() && text[at].isLetterOrDigit()) {
                faults += "a word is broken: \"${text.take(at)}|${text.drop(at)}\""
            }
        }
        if (layout.losesText() && mayBeShortened.none { text.startsWith(it) }) {
            faults += "text is cut off: \"$text\""
        }
    }
    faults += controlFaults()
    if (faults.isNotEmpty()) throw AssertionError("$page doesn't fit:\n" + faults.joinToString("\n"))
}

/**
 * Fails when something a finger or TalkBack can use has no spoken name, or is smaller than 48 dp.
 * What is scrolled out of sight is left alone.
 */
fun SemanticsNodeInteractionsProvider.assertReachable(page: String) {
    val faults = controlFaults()
    if (faults.isNotEmpty()) throw AssertionError("$page can't be used by everyone:\n" + faults.joinToString("\n"))
}

private fun SemanticsNodeInteractionsProvider.controlFaults(): Set<String> {
    val faults = linkedSetOf<String>()
    for (node in onAllNodes(anything).fetchSemanticsNodes()) {
        val isControl = controls.any { it in node.config }
        // Left out for TalkBack on purpose, next to a button that does the same.
        if (!isControl || SemanticsProperties.HideFromAccessibility in node.config) continue
        if (node.isScrolledSideways() || node.boundsInRoot.height <= 0f) continue
        val name = node.config.toString()
        if (!node.hasSpokenName()) faults += "no spoken name at ${node.boundsInRoot}: $name"
        if (SemanticsActions.OnClick !in node.config) continue
        if (node.boundsInRoot.width < node.size.width - 1) faults += "cut off at a side: $name"
        // Part of it is above or below the screen.
        if (node.boundsInRoot.height < node.size.height - 1) continue
        val smallest = with(node.layoutInfo.density) { 48 * density } - 1
        val touch = node.touchBoundsInRoot
        if (touch.width < smallest || touch.height < smallest) faults += "smaller than 48 dp: $name"
    }
    return faults
}

private val controls = listOf(SemanticsActions.OnClick, SemanticsActions.SetText, SemanticsActions.SetProgress)

private fun SemanticsNode.hasSpokenName(): Boolean =
    config.getOrNull(SemanticsProperties.Text).orEmpty().any { it.text.isNotBlank() } ||
        config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it.isNotBlank() }

// A field scrolls what is typed in it, so only fixed text can be cut off.
private fun SemanticsNode.isInAField(): Boolean =
    generateSequence(this) { it.parent }.any { SemanticsProperties.EditableText in it.config }

private fun SemanticsNode.isScrolledSideways(): Boolean =
    generateSequence(parent) { it.parent }.any { SemanticsProperties.HorizontalScrollAxisRange in it.config }

// Not hasVisualOverflow: the layout a test is given says so for short texts that show in full.
private fun TextLayoutResult.losesText(): Boolean =
    multiParagraph.didExceedMaxLines ||
        // A line a little taller than its box still shows its letters.
        multiParagraph.height > size.height * 1.25f + 1 ||
        (0 until lineCount).any { isLineEllipsized(it) || getLineRight(it) - getLineLeft(it) > size.width + 1 }
