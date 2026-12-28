package com.littleheroes.feature.quests

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** One shape of a picture: SVG path data, filled, or a line when [line] is set. */
private class Shape(val data: String, val color: Long, val line: Float = 0f, val turn: Float = 0f, val aroundX: Float = 0f, val aroundY: Float = 0f)

/** Pictures for kids who can't read yet, 240 by 120, from the approved sketches. Edges may be cut off. */
internal enum class QuestPicture(private vararg val shapes: Shape) {
    Brush(
        back(0x5FBAFF),
        Shape(dot(196f, 30f, 10f) + dot(214f, 52f, 6f) + dot(36f, 88f, 8f), 0xCCE5FF),
        Shape("M50 56h144a8 8 0 0 1 0 16h-144a8 8 0 0 1 0-16z", 0xFFB961, 0f, -18f, 120f, 60f),
        Shape("M155 32h38a5 5 0 0 1 5 5v16a5 5 0 0 1-5 5h-38a5 5 0 0 1-5-5V37a5 5 0 0 1 5-5z", 0xFFFFFF, 0f, -18f, 120f, 60f),
        Shape("M160 34v22M172 34v22M184 34v22", 0xA3D3FF, 4f, -18f, 120f, 60f),
        Shape("M148 34c4-14 14-6 20-12 8 6 24-4 32 10z", 0x54E98A, 0f, -18f, 120f, 60f),
    ),
    Bed(
        back(0xFFB961),
        Shape("M44 30h12v70h-12zM186 54h12v46h-12z", 0x8A5A2B),
        Shape("M50 68h142v22h-142zM69 52h26a9 9 0 0 1 9 9v11h-44v-11a9 9 0 0 1 9-9z", 0xFFFFFF),
        Shape("M100 60h70q18 0 18 14v16h-88z", 0x006D37),
        Shape("M100 60h18v30h-18z", 0x54E98A),
    ),
    Table(
        back(0xA3D3FF),
        Shape("M0 92h240v28h-240z", 0x8A5A2B),
        Shape(dot(120f, 58f, 40f), 0xFFFFFF),
        Shape(dot(120f, 58f, 25f), 0xCCE5FF),
        Shape("M56 22v24q0 10 8 10t8-10V22M64 22v72M180 94V22", 0x33414D, 5f),
        Shape("M180 22q16 10 10 40h-10z", 0x33414D),
    ),
    Pet(
        back(0x2ECC71),
        Shape("M52 78h72l10 26H42z", 0xA33B2B),
        Shape("M52 78a36 9 0 1 0 72 0a36 9 0 1 0-72 0z", 0x5E3B18),
        Shape("M142 92a30 22 0 1 0 60 0a30 22 0 1 0-60 0z" + dot(168f, 52f, 24f), 0x8A5A2B),
        Shape("M146 38q-14 4-10 32 14 0 16-22zM190 38q14 4 10 32-14 0-16-22z", 0x5E3B18),
        Shape("M155 62a13 10 0 1 0 26 0a13 10 0 1 0-26 0z", 0xFFDDB9),
        Shape(dot(160f, 48f, 3f) + dot(177f, 48f, 3f) + dot(168f, 57f, 4f), 0x000000),
    ),
    Toys(
        back(0xCCE5FF),
        Shape("M44 58h84v44H44z", 0xE89300),
        Shape("M38 50h96v12H38z", 0x8A5A2B),
        Shape(dot(70f, 40f, 16f), 0xE4574B),
        Shape("M92 22h26v26h-26z", 0x2ECC71),
        Shape(dot(178f, 80f, 24f), 0x5FBAFF),
        Shape("M156 72q22 14 44 0M178 56v48", 0xFFFFFF, 5f),
    ),
    Book(
        back(0xE89300),
        Shape("M120 36q-30-18-72-8v66q42-10 72 8 30-18 72-8V28q-42-10-72 8z", 0xFFFFFF),
        Shape("M120 36v66", 0xBBBBBB, 3f),
        Shape("M62 46q24-4 44 4M62 60q24-4 44 4M62 74q24-4 44 4", 0xA3B4C2, 4f),
        Shape("M158 48l5 11 12 1-9 8 3 12-11-7-11 7 3-12-9-8 12-1z", 0xFFB961),
    ),
    Move(
        back(0x54E98A),
        Shape(dot(120f, 34f, 14f), 0xFFDDB9),
        Shape("M120 48v28M120 56L88 40M120 56l32-16M120 76l-22 22M120 76l22 22", 0x003919, 10f),
        Shape("M80 112a40 5 0 1 0 80 0a40 5 0 1 0-80 0z", 0x1C8F4D),
    ),
    Draw(
        back(0xFFDDB9),
        Shape("M50 20h110v82h-110z", 0xFFFFFF),
        Shape(dot(82f, 46f, 12f), 0xFFB961),
        Shape("M58 94l30-26 18 14 20-24 28 36z", 0x2ECC71),
        Shape("M168 24h16v62h-16z", 0x5FBAFF, 0f, 35f, 176f, 66f),
        Shape("M168 86h16l-8 16z", 0x33414D, 0f, 35f, 176f, 66f),
    ),
    Water(
        back(0x003351),
        Shape("M84 22h72l-10 82H94z", 0xCCE5FF),
        Shape("M88 48h64l-7 52H95z", 0x5FBAFF),
        Shape("M132 6h7v70h-7z", 0xFFB961, 0f, 14f, 135f, 40f),
    ),

    // The quests below aren't in the sketches. Same style.
    Snack(
        back(0x2ECC71),
        Shape("M120 40c-14-14-42-8-42 20 0 26 20 46 34 42 5-2 11-2 16 0 14 4 34-16 34-42 0-28-28-34-42-20z", 0xE4574B),
        Shape("M120 40q0-16 8-24", 0x5E3B18, 5f),
        Shape("M128 26q14-14 30-6-10 14-30 6z", 0x006D37),
        Shape(dot(98f, 58f, 7f), 0xFFB4AB),
    ),
    Hands(
        back(0xA3D3FF),
        Shape("M70 20h46v14H92v14H78V34h-8z", 0x33414D),
        Shape("M85 52v36", 0x5FBAFF, 8f),
        Shape("M60 96q24-22 54-14l34 8q10 4 4 12-40 14-92 6z", 0xFFDDB9),
        Shape(dot(130f, 66f, 10f) + dot(152f, 52f, 7f) + dot(168f, 74f, 12f) + dot(112f, 60f, 6f), 0xFFFFFF),
    ),
    Kind(
        back(0xFFDDB9),
        Shape("M120 102C76 72 66 54 66 40a26 26 0 0 1 54-6 26 26 0 0 1 54 6c0 14-10 32-54 62z", 0xE4574B),
        Shape("M82 40a11 11 0 0 1 11-11", 0xFFFFFF, 6f),
    ),
    Night(
        back(0x003351),
        Shape("M136 20a42 42 0 1 0 34 62 34 34 0 0 1-34-62z", 0xFFDDB9),
        Shape("M60 26l4 9 10 1-8 7 2 10-8-5-8 5 2-10-8-7 10-1zM190 40l3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z", 0xFFB961),
        Shape("M0 104q60-16 120-4t120-6v26H0z", 0x09141E),
    ),
    Clothes(
        back(0xCCE5FF),
        Shape("M88 24l-34 20 12 22 14-6v44h80V60l14 6 12-22-34-20q-32 18-64 0z", 0x2ECC71),
        Shape("M120 48l5 11 12 1-9 8 3 12-11-7-11 7 3-12-9-8 12-1z", 0xFFFFFF),
    ),
    Star(
        back(0x004B73),
        Shape("M120 16l13 28 31 4-23 21 6 31-27-15-27 15 6-31-23-21 31-4z", 0xFFB961),
        Shape(dot(56f, 34f, 5f) + dot(190f, 86f, 6f) + dot(196f, 28f, 4f) + dot(44f, 88f, 4f), 0xCCE5FF),
    ),
    ;

    val image: ImageVector by lazy {
        ImageVector.Builder(name, 240.dp, 120.dp, 240f, 120f).apply {
            shapes.forEach { shape ->
                val ink = SolidColor(Color(0xFF000000 or shape.color))
                if (shape.turn != 0f) addGroup(rotate = shape.turn, pivotX = shape.aroundX, pivotY = shape.aroundY)
                addPath(
                    addPathNodes(shape.data),
                    fill = ink.takeIf { shape.line == 0f },
                    stroke = ink.takeIf { shape.line > 0f },
                    strokeLineWidth = shape.line,
                    strokeLineCap = StrokeCap.Round,
                )
                if (shape.turn != 0f) clearGroup()
            }
        }.build()
    }

    companion object {
        /** Families name their own quests, so the words in them decide. The first match wins. */
        private val words = listOf(
            Brush to "brush|teeth|tooth|dent|floss",
            Night to "bedtime|sleep|pajama|night|lights",
            Bed to "\\bbed\\b|make_bed|blanket|pillow",
            Pet to "\\b(dog|cat|pet|fish|puppy|kitten|bird|hamster)s?\\b|feed",
            Table to "table|dish|plate|kitchen|dinner|breakfast|lunch",
            Snack to "snack|fruit|veg|\\beat|food|meal|healthy",
            Water to "water|drink|hydrat",
            Hands to "wash|hands|bath|shower|soap",
            Clothes to "dress|clothes|laundry|shirt|socks|shoes|coat|backpack",
            Toys to "toy|tidy|clean|room|pick up|block|trash",
            Book to "read|book|homework|story|school|study|letter|math",
            Draw to "draw|paint|color|craft|\\bart\\b",
            Move to "jump|hop|wiggle|exercise|workout|\\brun|dance|play outside|walk|stretch",
            Kind to "kind|gentle|share|help|hug|thank|sorry|love",
        ).map { (picture, pattern) -> picture to Regex(pattern, RegexOption.IGNORE_CASE) }

        fun of(id: String, title: String): QuestPicture =
            words.firstOrNull { (_, pattern) -> pattern.containsMatchIn(title) }?.first
                ?: words.firstOrNull { (_, pattern) -> pattern.containsMatchIn(id.replace('_', ' ')) }?.first
                ?: Star
    }
}

private fun back(color: Long) = Shape("M0 0h240v120h-240z", color)

private fun dot(x: Float, y: Float, r: Float) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"
