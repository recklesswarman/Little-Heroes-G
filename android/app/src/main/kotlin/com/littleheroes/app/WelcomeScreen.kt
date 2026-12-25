package com.littleheroes.app

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

enum class DeviceRole { Kid, Parent }

/** First screen on a new device. Milestone 1 replaces the answer with real sign-in. */
@Composable
fun WelcomeScreen(modifier: Modifier = Modifier) {
    var role by rememberSaveable { mutableStateOf<DeviceRole?>(null) }
    BackHandler(enabled = role != null) { role = null }

    Surface(modifier.fillMaxSize()) {
        Column(
            Modifier
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            when (role) {
                null -> RolePicker(onPick = { role = it })
                DeviceRole.Kid -> Picked(R.string.role_picked_kid, onBack = { role = null })
                DeviceRole.Parent -> Picked(R.string.role_picked_parent, onBack = { role = null })
            }
        }
    }
}

@Composable
private fun RolePicker(onPick: (DeviceRole) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Title(R.string.role_question)
    RoleCard(R.string.role_kid, R.string.role_kid_detail, colors.primary, colors.onPrimary) { onPick(DeviceRole.Kid) }
    RoleCard(R.string.role_parent, R.string.role_parent_detail, colors.tertiary, colors.onTertiary) { onPick(DeviceRole.Parent) }
}

@Composable
private fun RoleCard(
    @StringRes title: Int,
    @StringRes detail: Int,
    container: Color,
    content: Color,
    onClick: () -> Unit,
) {
    Card(
        onClick = onClick,
        modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        colors = CardDefaults.cardColors(containerColor = container, contentColor = content),
    ) {
        Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(title), style = MaterialTheme.typography.headlineSmall)
            Text(stringResource(detail), style = MaterialTheme.typography.bodyLarge)
        }
    }
}

@Composable
private fun Picked(@StringRes title: Int, onBack: () -> Unit) {
    Title(title)
    Text(stringResource(R.string.sign_in_coming), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
    TextButton(onClick = onBack) { Text(stringResource(R.string.go_back)) }
}

@Composable
private fun Title(@StringRes text: Int) {
    Text(
        stringResource(text),
        modifier = Modifier.padding(bottom = 8.dp).semantics { heading() },
        style = MaterialTheme.typography.headlineLarge,
        textAlign = TextAlign.Center,
    )
}
