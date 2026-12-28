package com.littleheroes.feature.signin

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.allCaps
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.isSensitiveData
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.intl.Locale
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.data.Account
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.PageHeader
import com.littleheroes.core.design.ScrollingPage
import com.littleheroes.core.design.SideButton
import com.littleheroes.core.design.hideTypedText

/** Codes are plain English letters, whatever language the device speaks. */
private val CODE_LETTERS = Locale("en")

/**
 * Sign-in and household link. The app shows it until the account is ready.
 * [onBack] leaves sign-in, to change who uses this device.
 */
@Composable
fun SignInFlow(
    services: HeroServices,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    googleClientId: String = stringResource(R.string.google_server_client_id),
    sheet: CredentialSheet = AndroidCredentialSheet,
) {
    val model = viewModel { SignInModel(services, sheet) }
    val account by services.account.account.collectAsStateWithLifecycle()
    val activity = LocalActivity.current
    DisposableEffect(model) {
        // A rotation comes straight back here. Any other way out forgets what was typed.
        onDispose { if (activity?.isChangingConfigurations != true) model.clear() }
    }

    ScrollingPage(modifier.fillMaxSize().safeDrawingPadding()) {
        val current = account
        when {
            current is Account.NoHousehold -> JoinPage(model, current.email)
            model.resetting -> ResetPage(model)
            else -> SignInPage(model, googleClientId, onBack)
        }
    }
}

@Composable
private fun SignInPage(model: SignInModel, googleClientId: String, onBack: () -> Unit) {
    BackHandler(onBack = onBack)
    PageHeader(stringResource(R.string.signin_title), detail = stringResource(R.string.signin_detail), onBack = onBack)
    Form {
        EmailField(model.email, ImeAction.Next, onDone = {})
        PasswordField(model.password, onDone = model::signIn)
        ProblemNotice(model.problem)
        MainButton(stringResource(R.string.signin_title), model::signIn, Modifier.fillMaxWidth(), busy = model.busy)
        val activity = LocalActivity.current
        if (googleClientId.isNotBlank() && activity != null) {
            SideButton(
                stringResource(R.string.signin_google),
                onClick = { model.signInWithGoogle(activity, googleClientId) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !model.busy,
            )
        }
        TextButton(onClick = { model.openReset(true) }, enabled = !model.busy) { Text(stringResource(R.string.signin_forgot)) }
    }
}

@Composable
private fun ResetPage(model: SignInModel) {
    val close = { model.openReset(false) }
    BackHandler(onBack = close)
    PageHeader(stringResource(R.string.reset_title), detail = stringResource(R.string.reset_detail), onBack = close)
    Form {
        EmailField(model.email, ImeAction.Done, onDone = model::sendReset)
        if (model.resetSent) Notice(stringResource(R.string.reset_sent))
        ProblemNotice(model.problem)
        MainButton(stringResource(R.string.reset_send), model::sendReset, Modifier.fillMaxWidth(), busy = model.busy)
    }
}

@Composable
private fun JoinPage(model: SignInModel, email: String?) {
    // Cleared only now, so the password manager could still offer to save it.
    LaunchedEffect(model) { model.clearPassword() }
    BackHandler(onBack = model::useAnotherAccount)
    PageHeader(stringResource(R.string.join_title), detail = stringResource(R.string.join_detail))
    Form {
        JoinFields(model, onJoin = model::join)
        if (email != null) {
            Text(
                stringResource(R.string.join_signed_in_as, email),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        SideButton(stringResource(R.string.join_other_account), model::useAnotherAccount, enabled = !model.busy)
    }
}

@Composable
private fun JoinFields(model: SignInModel, onJoin: () -> Unit) {
    CodeField(
        model.householdCode,
        R.string.join_code,
        if (model.showPairing) ImeAction.Next else ImeAction.Done,
        onDone = onJoin,
        inputTransformation = InputTransformation.allCaps(CODE_LETTERS),
    )
    if (model.showPairing) {
        CodeField(
            model.pairingCode,
            R.string.join_pairing,
            ImeAction.Done,
            onDone = onJoin,
            detail = stringResource(R.string.join_pairing_detail),
        )
    } else {
        TextButton(onClick = model::openPairing) { Text(stringResource(R.string.join_have_pairing)) }
    }
    ProblemNotice(model.problem)
    MainButton(stringResource(R.string.join_button), onJoin, Modifier.fillMaxWidth(), busy = model.busy)
}

/** Puts a kids' tablet in the household, without anyone signing in. [onBack] changes who uses this device. */
@Composable
fun KidJoinFlow(services: HeroServices, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val model = viewModel(key = "kid join") { SignInModel(services, AndroidCredentialSheet) }
    val activity = LocalActivity.current
    DisposableEffect(model) {
        onDispose { if (activity?.isChangingConfigurations != true) model.clear() }
    }
    BackHandler(onBack = onBack)
    ScrollingPage(modifier.fillMaxSize().safeDrawingPadding()) {
        PageHeader(stringResource(R.string.kid_join_title), detail = stringResource(R.string.kid_join_detail), onBack = onBack)
        Form { JoinFields(model, onJoin = model::joinAsKid) }
    }
}

@Composable
private fun Form(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

@Composable
private fun EmailField(state: TextFieldState, imeAction: ImeAction, onDone: () -> Unit) {
    OutlinedTextField(
        state,
        Modifier.fillMaxWidth().semantics { contentType = ContentType.Username + ContentType.EmailAddress },
        label = { Text(stringResource(R.string.signin_email)) },
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email, imeAction = imeAction),
        onKeyboardAction = { default -> if (imeAction == ImeAction.Done) onDone() else default() },
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = MaterialTheme.shapes.medium,
    )
}

@Composable
private fun PasswordField(state: TextFieldState, onDone: () -> Unit) {
    var visible by remember { mutableStateOf(false) }
    OutlinedSecureTextField(
        state,
        Modifier.fillMaxWidth()
            .then(if (visible) Modifier else Modifier.hideTypedText(state))
            .semantics { contentType = ContentType.Password },
        label = { Text(stringResource(R.string.signin_password)) },
        textObfuscationMode = if (visible) TextObfuscationMode.Visible else TextObfuscationMode.RevealLastTyped,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
        onKeyboardAction = { onDone() },
        shape = MaterialTheme.shapes.medium,
    )
    TextButton(onClick = { visible = !visible }) {
        Text(stringResource(if (visible) R.string.signin_hide_password else R.string.signin_show_password))
    }
}

/** Codes use the password keyboard, which doesn't learn or suggest what was typed. */
@Composable
private fun CodeField(
    state: TextFieldState,
    label: Int,
    imeAction: ImeAction,
    onDone: () -> Unit,
    detail: String? = null,
    inputTransformation: InputTransformation? = null,
) {
    OutlinedTextField(
        state,
        // The code stays readable, to check what was typed, but only to screen readers.
        Modifier.fillMaxWidth().semantics { isSensitiveData = true },
        label = { Text(stringResource(label)) },
        supportingText = detail?.let { { Text(it) } },
        inputTransformation = inputTransformation,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = imeAction),
        onKeyboardAction = { default -> if (imeAction == ImeAction.Done) onDone() else default() },
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = MaterialTheme.shapes.medium,
    )
}
