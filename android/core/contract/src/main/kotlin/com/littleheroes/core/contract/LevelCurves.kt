package com.littleheroes.core.contract

/** A level, the XP earned inside it, and the XP that level needs. */
data class LevelProgress(val level: Int, val xpIntoLevel: Long, val xpNext: Long)

/**
 * Kotlin port of shared/ledger/curves.js, for showing levels and progress bars.
 * The server still decides every award. LevelCurvesTest compares this with the web's own code.
 */
object LevelCurves {
    const val HERO_LEVEL_UP_BONUS_TOKENS = 50
    const val PET_MAX_LEVEL = 25
    private const val HERO_BASE_XP_NEXT = 100L
    private const val HERO_XP_GROWTH = 1.35
    private const val HERO_DEFAULT_MAX_LEVEL = 100

    private val defaultHeroTable = heroCumXpTable(HERO_DEFAULT_MAX_LEVEL)

    /** Total XP at which each hero level starts. Index 0 is level 1. */
    fun heroCumXpTable(maxLevel: Int): List<Long> {
        var xpNext = HERO_BASE_XP_NEXT
        var total = 0L
        return buildList {
            add(0L)
            repeat(maxOf(2, maxLevel) - 1) {
                total += xpNext
                add(total)
                xpNext = Math.round(xpNext * HERO_XP_GROWTH)
            }
        }
    }

    fun heroXpNeededForLevel(level: Int): Long {
        require(level >= 1) { "Hero level must be >= 1, got $level" }
        val table = if (level < defaultHeroTable.size) defaultHeroTable else heroCumXpTable(level + 2)
        return table[level] - table[level - 1]
    }

    fun heroLevelFromCum(cumXp: Long): LevelProgress {
        require(cumXp >= 0) { "cumXp must not be negative" }
        var table = defaultHeroTable
        while (cumXp >= table.last()) table = heroCumXpTable(table.size + 50)
        val level = table.indexOfFirst { it > cumXp }
        return LevelProgress(level, cumXp - table[level - 1], table[level] - table[level - 1])
    }

    fun heroCumFrom(level: Int, xpIntoLevel: Long = 0): Long {
        require(level >= 1 && xpIntoLevel >= 0) { "Bad hero level $level or XP $xpIntoLevel" }
        val table = if (level <= defaultHeroTable.size) defaultHeroTable else heroCumXpTable(level + 2)
        return table[level - 1] + xpIntoLevel
    }

    fun petCumForLevel(level: Int): Long {
        require(level >= 0) { "Pet level must not be negative" }
        val clamped = level.coerceIn(1, PET_MAX_LEVEL).toLong()
        return 50 * clamped * (clamped - 1)
    }

    fun petLevelFromCum(cumXp: Long): LevelProgress {
        require(cumXp >= 0) { "cumXp must not be negative" }
        val level = (PET_MAX_LEVEL downTo 1).first { petCumForLevel(it) <= cumXp }
        return LevelProgress(level, cumXp - petCumForLevel(level), level * 100L)
    }

    fun petCumFrom(level: Int, xpIntoLevel: Long = 0): Long {
        require(level >= 1 && xpIntoLevel >= 0) { "Bad pet level $level or XP $xpIntoLevel" }
        return petCumForLevel(level) + xpIntoLevel
    }

    fun applyBuffPercent(base: Long, buffPercent: Long, maxBuffPercent: Long = 50): Long {
        require(base >= 0 && buffPercent in 0..maxBuffPercent) { "Bad base $base or buff $buffPercent" }
        return base + Math.round(base * buffPercent / 100.0)
    }

    fun buffPercentFromObserved(base: Long, observed: Long, maxBuffPercent: Long = 50): Long {
        require(base >= 0 && maxBuffPercent >= 0) { "Bad base $base" }
        return if (base == 0L || observed <= base) 0 else minOf(maxBuffPercent, (observed - base) * 100 / base)
    }
}
