package com.littleheroes.feature.profile

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.camera.PhotoCamera
import com.littleheroes.core.camera.TabletCamera
import com.littleheroes.core.camera.loadPhoto
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.design.KidDialog
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.HeroPicture
import com.littleheroes.core.kid.HeroPictureChoice
import com.littleheroes.core.kid.KidAvatar
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.kid.readyMadePicture
import com.littleheroes.core.kid.readyMadePictures
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidPill
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTab
import com.littleheroes.core.pictures.KidTabs
import com.littleheroes.core.pictures.kidTitle
import com.littleheroes.core.pictures.softEnd
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val panel = RoundedCornerShape(28.dp)

/** Boards 95 to 98: take a photo or pick one, look at it, and use it. Nothing leaves the tablet before that. */
@Composable
internal fun PhotoPage(scope: KidScope, camera: PhotoCamera = LocalContext.current.let { context -> remember(context) { TabletCamera(context, isFront = true) } }) {
    val model = viewModel { PhotoViewModel(scope.services) }
    val context = LocalContext.current
    var isLooking by rememberSaveable { mutableStateOf(false) }
    var isRefused by rememberSaveable { mutableStateOf(false) }
    fun isAllowed() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    val ask = rememberLauncherForActivityResult(RequestPermission()) {
        isLooking = it
        isRefused = !it
    }
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri -> if (uri != null) model.photoFrom { loadPhoto(context, uri) } }
    val photo = model.photo
    fun back() = when {
        photo != null -> model.drop()
        isLooking -> isLooking = false
        else -> scope.nav.back()
    }
    BackHandler(enabled = photo != null || isLooking) { back() }

    KidPage(scope, stringResource(R.string.profile_photo), onBack = ::back) {
        val problem = when {
            model.failed -> R.string.hero_photo_failed
            isRefused && !isAllowed() -> R.string.hero_photo_camera_off
            else -> null
        }
        if (problem != null) {
            Text(
                stringResource(problem),
                Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(18.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                style = KidType.body,
            )
        }
        when {
            photo != null -> PictureAndWords(
                {
                    val words = stringResource(R.string.hero_photo_yours)
                    Image(
                        photo.asImageBitmap(), words,
                        Modifier.fillMaxHeight().aspectRatio(1f, matchHeightConstraintsFirst = true).clip(panel).circled(), contentScale = ContentScale.Crop,
                    )
                },
            ) {
                Text(stringResource(R.string.hero_photo_good), style = KidType.title)
                Text(stringResource(R.string.hero_photo_circle), style = KidType.body)
                KidButton(stringResource(R.string.hero_photo_use), { model.use(scope.nav::back) }, busy = model.isBusy)
                KidQuietButton(stringResource(R.string.hero_photo_again), model::drop, enabled = !model.isBusy)
            }
            isLooking -> PictureAndWords(
                {
                    val words = stringResource(R.string.hero_photo_viewfinder)
                    if (camera.state == CameraState.Missing) {
                        Text(stringResource(R.string.hero_photo_no_camera), Modifier.padding(24.dp), style = KidType.section, textAlign = TextAlign.Center)
                    } else {
                        camera.Viewfinder(Modifier.fillMaxSize().semantics { contentDescription = words })
                        if (camera.state == CameraState.Starting) CircularProgressIndicator()
                    }
                },
            ) {
                Text(stringResource(R.string.hero_photo_look), style = KidType.title)
                KidButton(
                    stringResource(R.string.hero_photo_snap), { model.photoFrom(camera::takePhoto) },
                    enabled = camera.state == CameraState.Ready, busy = model.isBusy, icon = KidIcons.Camera,
                )
                KidQuietButton(stringResource(R.string.hero_photo_again), { isLooking = false })
            }
            else -> BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                val take: @Composable (Modifier) -> Unit = {
                    BigChoice(KidIcons.Camera, stringResource(R.string.hero_photo_take), stringResource(R.string.hero_photo_take_text), it) {
                        if (isAllowed()) isLooking = true else ask.launch(Manifest.permission.CAMERA)
                    }
                }
                val choose: @Composable (Modifier) -> Unit = {
                    BigChoice(ProfileIcons.Picture, stringResource(R.string.hero_photo_pick), stringResource(R.string.hero_photo_pick_text), it) {
                        pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
                    }
                }
                if (isPhoneWindow()) {
                    val scroll = rememberScrollState()
                    val isOnItsSide = maxWidth > maxHeight
                    val least = (maxHeight - 12.dp) / 2
                    Column(Modifier.fillMaxSize().softEnd(scroll).verticalScroll(scroll)) {
                        if (isOnItsSide) Row(Modifier.height(IntrinsicSize.Max).heightIn(min = this@BoxWithConstraints.maxHeight), Arrangement.spacedBy(12.dp)) {
                            take(Modifier.weight(1f).fillMaxHeight())
                            choose(Modifier.weight(1f).fillMaxHeight())
                        } else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            take(Modifier.fillMaxWidth().heightIn(min = least))
                            choose(Modifier.fillMaxWidth().heightIn(min = least))
                        }
                    }
                } else if (maxWidth > maxHeight) Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    take(Modifier.weight(1f).fillMaxHeight())
                    choose(Modifier.weight(1f).fillMaxHeight())
                } else Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    take(Modifier.weight(1f).fillMaxWidth())
                    choose(Modifier.weight(1f).fillMaxWidth())
                }
            }
        }
    }
}

/** Darker outside the circle that becomes the picture. */
private fun Modifier.circled() = drawWithContent {
    drawContent()
    val radius = size.minDimension / 2
    val circle = Path().apply { addOval(Rect(center, radius)) }
    clipPath(circle, ClipOp.Difference) { drawRect(Color.Black.copy(alpha = 0.55f), Offset.Zero) }
    drawCircle(Color.White, radius - 2.dp.toPx(), style = Stroke(4.dp.toPx()))
}

/** A big picture with words and buttons beside it, or below it in a tall window. */
@Composable
private fun ColumnScope.PictureAndWords(picture: @Composable BoxScope.() -> Unit, words: @Composable ColumnScope.() -> Unit) = BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
    val frame = Modifier.clip(panel).background(MaterialTheme.colorScheme.surfaceContainer)
    val isPhone = isPhoneWindow()
    if ((isPhone || maxWidth >= 700.dp) && maxWidth > maxHeight) {
        Row(Modifier.fillMaxSize(), Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
            Box(frame.weight(1f).fillMaxHeight(), Alignment.Center, content = picture)
            Column(Modifier.width(if (isPhone) 270.dp else 330.dp).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), content = words)
        }
    } else {
        Column(Modifier.fillMaxSize(), Arrangement.spacedBy(16.dp)) {
            Box(frame.weight(1f).fillMaxWidth(), Alignment.Center, content = picture)
            Column(Modifier.heightIn(max = this@BoxWithConstraints.maxHeight * 0.6f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), content = words)
        }
    }
}

@Composable
private fun BigChoice(icon: ImageVector, title: String, text: String, modifier: Modifier, onClick: () -> Unit) =
    Surface(onClick, modifier, shape = panel, color = MaterialTheme.colorScheme.surfaceContainer) {
        // On a phone the page scrolls, and not each choice.
        val isPhone = isPhoneWindow()
        val scroll = if (isPhone) Modifier else Modifier.verticalScroll(rememberScrollState())
        Column(scroll.padding(20.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            Box(Modifier.size(if (isPhone) 88.dp else 124.dp).background(MaterialTheme.colorScheme.primary, CircleShape), Alignment.Center) {
                Icon(icon, null, Modifier.size(if (isPhone) 44.dp else 60.dp), tint = MaterialTheme.colorScheme.onPrimary)
            }
            Text(title, style = kidTitle(if (isPhone) 23.sp else 28.sp), textAlign = TextAlign.Center)
            Text(text, style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
    }

/** Boards 99 and 100: faces in five styles, made from the kid's name. */
@Composable
internal fun DesignPage(scope: KidScope) {
    val assets = LocalContext.current.assets
    val maker = remember(assets) { HeroFaces(assets) }
    var styleIndex by rememberSaveable { mutableIntStateOf(0) }
    var roll by rememberSaveable { mutableIntStateOf(0) }
    var picked by rememberSaveable { mutableIntStateOf(-1) }
    val style = maker.styles[styleIndex]
    val faces by produceState<Pair<Int, List<HeroFace>>?>(null, styleIndex, roll) {
        value = styleIndex to withContext(Dispatchers.Default) { maker.choices(scope.kid.name, style, roll) }
    }
    // While another style is drawn, the last one's faces must not be tapped.
    val shown = faces?.takeIf { it.first == styleIndex }?.second.orEmpty()
    val face = shown.getOrNull(picked)

    KidPage(scope, stringResource(R.string.profile_design), onBack = scope.nav::back) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val isWide = maxWidth >= 900.dp
            val preview: @Composable (Dp) -> Unit = { size ->
                if (face == null) KidAvatar(scope.kid, size = size) else HeroPicture(face.picture, Modifier.size(size).clip(CircleShape))
            }
            val words: @Composable (TextAlign) -> Unit = {
                Text(if (face == null) stringResource(R.string.design_pick) else stringResource(R.string.design_is_you, scope.kid.name), style = KidType.title, textAlign = it)
                Text(stringResource(if (face == null) R.string.design_pick_text else R.string.design_is_you_text), style = KidType.body, textAlign = it)
            }
            val buttons: @Composable () -> Unit = {
                if (face != null) {
                    KidButton(stringResource(R.string.design_use), {
                        if (setPicture(scope, face.picture) { scope.services.kid.profile.setPicture(face.picture, face.design) }) scope.nav.back()
                    })
                }
                KidQuietButton(stringResource(R.string.design_new), {
                    roll++
                    picked = -1
                })
            }
            val pickStyle = { i: Int ->
                styleIndex = i
                roll = 0
                picked = -1
            }
            val credit = @Composable {
                Text(stringResource(R.string.design_credit, style.credit), style = KidType.body.copy(fontSize = 15.sp, lineHeight = 20.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (isPhoneWindow()) {
                val scroll = rememberLazyGridState()
                LazyVerticalGrid(
                    GridCells.Adaptive(if (maxWidth > maxHeight) 130.dp else 96.dp), Modifier.fillMaxSize().softEnd(scroll), scroll,
                    verticalArrangement = Arrangement.spacedBy(10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Row(
                            Modifier.clip(panel).background(MaterialTheme.colorScheme.surfaceContainer).padding(14.dp),
                            Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
                        ) {
                            preview(92.dp)
                            Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) {
                                words(TextAlign.Start)
                                buttons()
                            }
                        }
                    }
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        FlowRow(Modifier.selectableGroup(), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) {
                            maker.styles.forEachIndexed { i, one -> KidPill(one.label, i == styleIndex, { pickStyle(i) }) }
                        }
                    }
                    itemsIndexed(shown) { i, one ->
                        val spoken = stringResource(R.string.design_face, style.label, i + 1)
                        PictureCard(i == picked, { picked = i }, Modifier.semantics { contentDescription = spoken }) {
                            HeroPicture(one.picture, Modifier.fillMaxWidth(0.9f).aspectRatio(1f).clip(CircleShape))
                        }
                    }
                    item(span = { GridItemSpan(maxLineSpan) }) { credit() }
                }
                return@BoxWithConstraints
            }
            val choices: @Composable (Modifier) -> Unit = { modifier ->
                Column(modifier, Arrangement.spacedBy(14.dp)) {
                    KidTabs(maker.styles.mapIndexed { i, one -> KidTab(i, one.label) }, styleIndex, pickStyle)
                    Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
                        if (shown.isEmpty()) {
                            val loading = stringResource(R.string.design_loading)
                            CircularProgressIndicator(Modifier.semantics { contentDescription = loading })
                        }
                        LazyVerticalGrid(GridCells.Fixed(3), Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            itemsIndexed(shown) { i, one ->
                                val spoken = stringResource(R.string.design_face, style.label, i + 1)
                                PictureCard(i == picked, { picked = i }, Modifier.semantics { contentDescription = spoken }) {
                                    HeroPicture(one.picture, Modifier.fillMaxWidth(0.8f).aspectRatio(1f).clip(CircleShape))
                                }
                            }
                        }
                    }
                    credit()
                }
            }
            val surface = MaterialTheme.colorScheme.surfaceContainer
            if (isWide) {
                Row(Modifier.fillMaxSize(), Arrangement.spacedBy(20.dp)) {
                    Column(
                        Modifier.width(330.dp).fillMaxHeight().clip(panel).background(surface).verticalScroll(rememberScrollState()).padding(24.dp),
                        Arrangement.spacedBy(14.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
                    ) {
                        preview(256.dp)
                        words(TextAlign.Center)
                        buttons()
                    }
                    choices(Modifier.weight(1f).fillMaxHeight())
                }
            } else {
                Column(Modifier.fillMaxSize(), Arrangement.spacedBy(16.dp)) {
                    Row(Modifier.fillMaxWidth().clip(panel).background(surface).padding(18.dp), Arrangement.spacedBy(18.dp), Alignment.CenterVertically) {
                        preview(if (this@BoxWithConstraints.maxWidth < 480.dp) 96.dp else 200.dp)
                        Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
                            words(TextAlign.Start)
                            buttons()
                        }
                    }
                    choices(Modifier.weight(1f).fillMaxWidth())
                }
            }
        }
    }
}

/** False when nobody is signed in any more. Then the page is about to go anyway. */
private fun setPicture(scope: KidScope, picture: String, save: () -> Unit = { scope.services.kid.profile.setPicture(picture) }): Boolean = try {
    save()
    true
} catch (_: HeroException) {
    false
}

@Composable
private fun PictureCard(isPicked: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) = Surface(
    onClick, modifier.semantics { selected = isPicked }, shape = panel, color = MaterialTheme.colorScheme.surfaceContainer,
    border = BorderStroke(3.dp, if (isPicked) MaterialTheme.colorScheme.primary else Color.Transparent),
) {
    Column(Modifier.padding(vertical = if (isPhoneWindow()) 12.dp else 22.dp, horizontal = if (isPhoneWindow()) 6.dp else 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally, content)
}

/** Boards 101 and 102: the web's own pictures. A photo only goes away after a question. */
@Composable
internal fun ReadyPage(scope: KidScope) {
    val kids by remember(scope) { scope.services.kid.profile.kids }.collectAsStateWithLifecycle(null)
    val me = kids?.find { it.kid.id == scope.kid.id }
    val hasPhoto = me?.hasPhoto == true
    var asking by remember { mutableStateOf<HeroPictureChoice?>(null) }
    fun use(choice: HeroPictureChoice) {
        if (setPicture(scope, choice.url)) scope.nav.back()
    }
    KidPage(scope, stringResource(R.string.profile_ready), onBack = scope.nav::back) {
        Text(stringResource(if (hasPhoto) R.string.ready_has_photo else R.string.ready_tap), style = KidType.body, color = MaterialTheme.colorScheme.onSurfaceVariant)
        val scroll = rememberLazyGridState()
        val isPhone = isPhoneWindow()
        LazyVerticalGrid(
            GridCells.Adaptive(if (isPhone) 140.dp else 190.dp), Modifier.weight(1f).fillMaxWidth().then(if (isPhone) Modifier.softEnd(scroll) else Modifier), scroll,
            verticalArrangement = Arrangement.spacedBy(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            val mine = readyMadePicture(me?.kid?.avatarUrl)
            items(readyMadePictures) { choice ->
                PictureCard(choice == mine, { if (hasPhoto) asking = choice else use(choice) }) {
                    HeroPicture(choice.url, Modifier.fillMaxWidth(0.86f).aspectRatio(1f).clip(CircleShape))
                    Text(choice.name, style = kidTitle(18.sp), textAlign = TextAlign.Center)
                }
            }
        }
    }
    asking?.let { choice ->
        KidDialog(stringResource(R.string.ready_swap), { asking = null }, text = stringResource(R.string.ready_swap_text, choice.name)) {
            val size = if (isPhoneWindow()) 84.dp else 110.dp
            Row(horizontalArrangement = Arrangement.spacedBy(if (isPhoneWindow()) 12.dp else 20.dp), verticalAlignment = Alignment.CenterVertically) {
                me?.let { KidAvatar(it.kid, size = size) }
                Icon(ProfileIcons.Swap, null, Modifier.size(32.dp))
                HeroPicture(choice.url, Modifier.size(size).clip(CircleShape))
            }
            KidButton(stringResource(R.string.ready_swap_it), { use(choice) })
            KidQuietButton(stringResource(R.string.ready_keep), { asking = null })
        }
    }
}
