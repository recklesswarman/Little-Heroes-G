package com.littleheroes.widget.window

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.littleheroes.widget.R

@Composable
internal fun KidPickWindow(model: KidPickModel, onClose: () -> Unit, onOpenApp: () -> Unit, onPicked: () -> Unit) = when (val state = model.state) {
    KidPickModel.State.Loading -> LoadingWindow(onClose)
    KidPickModel.State.SignedOut -> PlainWindow(stringResource(R.string.widget_pick_signed_out_title), stringResource(R.string.widget_pick_signed_out), onClose, onOpenApp)
    KidPickModel.State.Picked -> LaunchedEffect(Unit) { onPicked() }
    is KidPickModel.State.Pick -> WindowFrame(stringResource(R.string.widget_pick_title), onClose, buttons = { CloseButton(onClose) }) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            state.kids.forEach { kid ->
                Button(
                    onClick = { model.pick(kid.id) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
                    shape = CircleShape,
                    colors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                ) { Text(kid.name, style = MaterialTheme.typography.titleMedium) }
            }
        }
    }
}
