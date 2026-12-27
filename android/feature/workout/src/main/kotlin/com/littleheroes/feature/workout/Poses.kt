package com.littleheroes.feature.workout

/*
 * How a kid stands in each move: two poses that the drawing goes back and forth between, on a grid
 * of 260 by 250. In order: head x, y and where it looks (-1 left, 1 right); neck; hip; the elbow and
 * hand of the back arm, then the front arm; the knee and foot of the back leg, then the front leg;
 * and the point the back bends toward.
 */
internal class Pose(val points: FloatArray, val toes: Int = 1, val isFlipped: Boolean = false, val lines: String = "")

internal val poses: List<Pair<Pose, Pose>> = listOf(
    Pair(
        Pose(
            floatArrayOf(146f, 52f, 1f, 132f, 98f, 124f, 148f, 102f, 112f, 88f, 136f, 156f, 122f, 180f, 104f, 98f, 172f, 66f, 166f, 158f, 160f, 150f, 204f, 128f, 123f),
            lines = "M30 96h34M18 124h40M34 152h26",
        ),
        Pose(
            floatArrayOf(146f, 48f, 1f, 132f, 94f, 124f, 144f, 160f, 118f, 184f, 98f, 100f, 110f, 86f, 134f, 156f, 156f, 148f, 200f, 96f, 170f, 62f, 170f, 128f, 119f),
            lines = "M24 88h34M34 118h34M20 146h30",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(56f, 128f, -1f, 88f, 128f, 168f, 100f, 82f, 170f, 74f, 214f, 106f, 166f, 112f, 218f, 178f, 154f, 204f, 212f, 162f, 154f, 154f, 216f, 128f, 114f), toes = -1,
        ),
        Pose(
            floatArrayOf(52f, 126f, -1f, 84f, 126f, 166f, 98f, 100f, 166f, 108f, 218f, 72f, 166f, 60f, 200f, 162f, 150f, 152f, 206f, 184f, 152f, 206f, 216f, 125f, 112f), toes = -1,
            lines = "M36 214l-12-10M34 228h-16M84 214l10-10",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(130f, 62f, 0f, 130f, 106f, 130f, 154f, 90f, 98f, 52f, 84f, 170f, 98f, 208f, 84f, 116f, 186f, 114f, 222f, 144f, 186f, 146f, 222f, 130f, 130f),
            lines = "M34 62q-14 20 0 42M226 62q14 20 0 42",
        ),
        Pose(
            floatArrayOf(130f, 42f, 0f, 130f, 86f, 130f, 132f, 90f, 66f, 58f, 38f, 170f, 66f, 202f, 38f, 104f, 150f, 98f, 186f, 156f, 150f, 162f, 186f, 130f, 109f),
            lines = "M100 214v14M130 210v18M160 214v14",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(130f, 54f, 0f, 130f, 100f, 130f, 150f, 98f, 126f, 112f, 102f, 162f, 126f, 148f, 102f, 118f, 186f, 116f, 222f, 164f, 134f, 162f, 176f, 130f, 125f),
        ),
        Pose(
            floatArrayOf(130f, 54f, 0f, 130f, 100f, 130f, 150f, 98f, 126f, 112f, 102f, 162f, 126f, 148f, 102f, 96f, 134f, 98f, 176f, 142f, 186f, 144f, 222f, 130f, 125f),
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(112f, 58f, -1f, 112f, 102f, 122f, 152f, 82f, 120f, 66f, 144f, 146f, 112f, 176f, 96f, 146f, 184f, 190f, 206f, 108f, 186f, 96f, 222f, 117f, 127f), toes = -1,
            lines = "M210 150q14-20 0-40",
        ),
        Pose(
            floatArrayOf(148f, 58f, 1f, 148f, 102f, 138f, 152f, 114f, 112f, 84f, 96f, 178f, 120f, 194f, 144f, 114f, 184f, 70f, 206f, 152f, 186f, 164f, 222f, 143f, 127f),
            lines = "M50 150q-14-20 0-40",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(130f, 76f, 0f, 130f, 116f, 130f, 160f, 102f, 82f, 108f, 34f, 158f, 82f, 152f, 34f, 122f, 190f, 120f, 218f, 138f, 190f, 140f, 218f, 130f, 138f),
        ),
        Pose(
            floatArrayOf(130f, 66f, 0f, 130f, 106f, 130f, 150f, 104f, 70f, 112f, 18f, 156f, 70f, 148f, 18f, 122f, 182f, 120f, 212f, 138f, 182f, 140f, 212f, 130f, 128f),
            lines = "M84 40V16M176 40V16",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(66f, 120f, -1f, 96f, 134f, 162f, 136f, 60f, 146f, 18f, 142f, 98f, 172f, 98f, 214f, 200f, 124f, 238f, 112f, 164f, 206f, 196f, 218f, 129f, 135f), toes = -1,
        ),
        Pose(
            floatArrayOf(66f, 120f, -1f, 96f, 134f, 162f, 136f, 60f, 142f, 18f, 134f, 98f, 172f, 98f, 214f, 200f, 140f, 238f, 146f, 164f, 206f, 196f, 218f, 129f, 135f), toes = -1,
            lines = "M226 92q16-2 20 12",
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(58f, 156f, -1f, 86f, 140f, 170f, 140f, 86f, 178f, 86f, 216f, 102f, 178f, 104f, 216f, 168f, 204f, 200f, 218f, 176f, 204f, 208f, 218f, 128f, 62f), toes = -1,
            lines = "M112 62q16-10 32 0",
        ),
        Pose(
            floatArrayOf(60f, 104f, -1f, 86f, 130f, 170f, 130f, 86f, 174f, 86f, 216f, 102f, 174f, 104f, 216f, 168f, 200f, 200f, 218f, 176f, 200f, 208f, 218f, 128f, 178f), toes = -1,
        ),
    ),
    Pair(
        Pose(
            floatArrayOf(66f, 120f, -1f, 96f, 134f, 162f, 136f, 98f, 172f, 98f, 214f, 58f, 150f, 18f, 144f, 164f, 206f, 196f, 218f, 200f, 124f, 238f, 112f, 129f, 135f), toes = -1, isFlipped = true,
        ),
        Pose(
            floatArrayOf(66f, 120f, -1f, 96f, 134f, 162f, 136f, 98f, 172f, 98f, 214f, 58f, 150f, 18f, 136f, 164f, 206f, 196f, 218f, 200f, 140f, 238f, 146f, 129f, 135f), toes = -1, isFlipped = true,
        ),
    ),
)

/** The Diplodocus has two sides. */
internal val otherSide = poses.last()
