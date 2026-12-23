/**
 * Canonical fallback daily micro-quests shared between frontend
 * (src/services/cloudFunctionsService.js) and Firebase Cloud Functions
 * (functions/src/subagents.ts via synced copy functions/src/fallbackMicroQuests.js).
 *
 * After editing this file, sync the Functions copy with:
 *   node scripts/sync-fallback-micro-quests.mjs
 */

/**
 * @typedef {Object} FallbackMicroQuestParams
 * @property {string} [ageTier]
 * @property {number} [childAge]
 * @property {string} [readingLevel]
 * @property {string} [gameDifficulty]
 * @property {string[]} [interests]
 * @property {string[]} [focusHabits]
 * @property {string[]} [focusAreas]
 * @property {string[]} [learningGaps]
 * @property {string[]} [avoidTopics]
 * @property {string[]} [completedHabits]
 * @property {string[]} [completedTaskIds]
 * @property {string} [timePhase]
 * @property {string} [petName]
 * @property {string} [childName]
 * @property {string} [heroName]
 */

/**
 * @typedef {Object} FallbackMicroQuest
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string} category
 * @property {string} timeWindow
 * @property {string} targetAction
 * @property {number} coinReward
 * @property {number} pointReward
 * @property {number} xpReward
 * @property {string} petCheer
 * @property {string} icon
 */

const VALID_READING_LEVELS = new Set(["pre_reader", "early", "independent"]);

/**
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeToken(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * @param {unknown} list
 * @returns {string[]}
 */
function normalizeList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

/**
 * @param {string} text
 * @param {string[]} avoidTopics
 * @returns {boolean}
 */
export function matchesFallbackAvoidTopic(text, avoidTopics = []) {
  if (!Array.isArray(avoidTopics) || avoidTopics.length === 0) return false;
  const haystack = String(text || "").toLowerCase();
  if (!haystack) return false;
  return avoidTopics.some((topic) => {
    const clean = String(topic || "").trim().toLowerCase();
    return clean.length > 1 && haystack.includes(clean);
  });
}

/**
 * @param {FallbackMicroQuestParams} [params]
 * @returns {boolean}
 */
export function isToddlerProfile(params = {}) {
  const { ageTier, childAge, readingLevel } = params || {};
  if (readingLevel === "pre_reader") return true;
  if (ageTier === "toddler") return true;
  return typeof childAge === "number" && Number.isFinite(childAge) && childAge <= 4;
}

/**
 * @param {FallbackMicroQuestParams} [params]
 * @returns {"pre_reader" | "early" | "independent"}
 */
export function resolveFallbackReadingLevel(params = {}) {
  const rawReading = typeof params?.readingLevel === "string" ? params.readingLevel.trim().toLowerCase() : "";
  if (VALID_READING_LEVELS.has(rawReading)) {
    return /** @type {"pre_reader" | "early" | "independent"} */ (rawReading);
  }
  const rawDiff = typeof params?.gameDifficulty === "string" ? params.gameDifficulty.trim().toLowerCase() : "";
  if (rawDiff === "easy") return "pre_reader";
  if (rawDiff === "hard") return "independent";
  if (isToddlerProfile(params)) return "pre_reader";
  return "early";
}

const FALLBACK_TEMPLATES = [
  {
    key: "water",
    habitSlugs: ["drinking_water"],
    learningTags: ["science", "health"],
    interestTags: ["ocean", "water", "swimming", "dinosaur", "dino", "sports"],
    phases: ["morning", "afternoon", "evening"],
    matchTokens: ["water", "drink", "hydrat", "drinking_water", "drink_water", "wp_hydration"],
    category: "active",
    timeWindow: "Anytime",
    targetAction: "Drink water",
    coinReward: 25,
    pointReward: 10,
    xpReward: 35,
    icon: "local_drink",
    copy: {
      pre_reader: {
        title: "Dino Water Splash!",
        safeTitle: "Hero Water Splash!",
        description: "Drink a full fresh cup of cool water to supercharge your hero energy!",
        petCheer: "*Splish splash!* High five for drinking water!"
      },
      early: {
        title: "Hydration Hero Checkpoint",
        safeTitle: "Hydration Hero Checkpoint",
        description: "Drink a full fresh cup of cool water to supercharge your hero energy!",
        petCheer: "*Splish splash!* High five for drinking water!"
      },
      independent: {
        title: "Hydration Mission Checkpoint",
        safeTitle: "Hydration Mission Checkpoint",
        description: "Refuel with a full glass of water and track your energy boost for your next mission!",
        petCheer: "*Energy surge!* Staying hydrated keeps your focus sharp!"
      }
    }
  },
  {
    key: "toys",
    habitSlugs: ["cleaning_toys"],
    learningTags: ["shapes", "geometry", "sorting"],
    interestTags: ["lego", "blocks", "robots", "cars", "building", "toys"],
    phases: ["afternoon", "evening", "morning"],
    matchTokens: ["toy", "tidy", "clean", "cleaning_toys", "clean_toys", "clean_room", "wp_tidy_room"],
    category: "afternoon",
    timeWindow: "Afternoon",
    targetAction: "Clean toys",
    coinReward: 30,
    pointReward: 15,
    xpReward: 40,
    icon: "toys",
    copy: {
      pre_reader: {
        title: "5-Toy Tidy Race!",
        safeTitle: "5-Toy Tidy Race!",
        description: "Put away 5 toys or blocks neatly into the hero toy bin!",
        petCheer: "*Happy stomp!* The playroom looks amazing!"
      },
      early: {
        title: "Toy Chest Speed Clear",
        safeTitle: "Toy Chest Speed Clear",
        description: "Put away 5 toys or blocks neatly into the hero toy bin!",
        petCheer: "*Happy stomp!* The playroom looks amazing!"
      },
      independent: {
        title: "Basecamp Gear Organization",
        safeTitle: "Basecamp Gear Organization",
        description: "Sort and return your gear, books, and games to their home spots so basecamp is mission-ready!",
        petCheer: "*Mission tidy!* Your basecamp looks ready for anything!"
      }
    }
  },
  {
    key: "story",
    habitSlugs: ["reading_homework"],
    learningTags: ["phonics", "reading", "sight words", "letters", "vocabulary"],
    interestTags: ["books", "stories", "space", "animals", "magic", "adventure", "dinosaurs"],
    phases: ["afternoon", "evening", "bedtime"],
    matchTokens: ["read", "book", "homework", "story", "reading_homework", "phonics", "wp_homework"],
    category: "learning",
    timeWindow: "Evening",
    targetAction: "Read book",
    coinReward: 35,
    pointReward: 20,
    xpReward: 45,
    icon: "menu_book",
    copy: {
      pre_reader: {
        title: "Picture Book Explorer",
        safeTitle: "Picture Book Explorer",
        description: "Flip through a favorite hero book and discover 3 colorful pictures!",
        petCheer: "*Flap flap!* Reading makes your brain so strong!"
      },
      early: {
        title: "Storybook Scholar",
        safeTitle: "Storybook Scholar",
        description: "Flip through a favorite hero book and discover 3 colorful pictures!",
        petCheer: "*Flap flap!* Reading makes your brain so strong!"
      },
      independent: {
        title: "Chapter Quest Investigator",
        safeTitle: "Chapter Quest Investigator",
        description: "Read a chapter or two on your own and share your favorite discovery or clue!",
        petCheer: "*Brilliant!* Every page powers up your explorer skills!"
      }
    }
  },
  {
    key: "brush",
    habitSlugs: ["brushing_teeth"],
    learningTags: ["health"],
    interestTags: ["superheroes", "dinosaurs", "music", "sparkle"],
    phases: ["morning", "bedtime", "evening"],
    matchTokens: ["brush", "teeth", "dental", "floss", "brushing_teeth", "brush_teeth_am", "brush_teeth_pm"],
    category: "morning",
    timeWindow: "Morning",
    targetAction: "Brush teeth",
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: "dentistry",
    copy: {
      pre_reader: {
        title: "Sparkle Smile Brush!",
        safeTitle: "Sparkle Smile Brush!",
        description: "Brush top and bottom teeth in tiny circles until they shine!",
        petCheer: "*Big grin!* What a bright, sparkling smile!"
      },
      early: {
        title: "Smile Shield Brush",
        safeTitle: "Smile Shield Brush",
        description: "Brush all your teeth for 2 minutes to power up your bright smile shield!",
        petCheer: "*Sparkle power!* Your smile shield is at full charge!"
      },
      independent: {
        title: "Dental Defense Challenge",
        safeTitle: "Dental Defense Challenge",
        description: "Complete a thorough 2-minute brush reaching every corner for maximum sparkle defense!",
        petCheer: "*Flawless defense!* That smile is unstoppable!"
      }
    }
  },
  {
    key: "meals",
    habitSlugs: ["healthy_meals"],
    learningTags: ["science", "nature"],
    interestTags: ["cooking", "baking", "food", "garden", "plants", "animals"],
    phases: ["morning", "afternoon", "evening"],
    matchTokens: ["veggie", "meal", "eat", "food", "snack", "fruit", "healthy_meals", "healthy_snack"],
    category: "active",
    timeWindow: "Anytime",
    targetAction: "Eat healthy snack",
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: "nutrition",
    copy: {
      pre_reader: {
        title: "Rainbow Crunch Bite!",
        safeTitle: "Rainbow Crunch Bite!",
        description: "Take crunchy bites of a colorful fruit or veggie snack!",
        petCheer: "*Yum yum!* Healthy bites make heroes strong!"
      },
      early: {
        title: "Hero Fuel Snack Quest",
        safeTitle: "Hero Fuel Snack Quest",
        description: "Enjoy a colorful fruit or veggie snack to fuel your next adventure!",
        petCheer: "*Power crunch!* Great job choosing hero fuel!"
      },
      independent: {
        title: "Explorer Nutrition Boost",
        safeTitle: "Explorer Nutrition Boost",
        description: "Pick a balanced, colorful snack and notice how healthy fuel powers your focus!",
        petCheer: "*Peak fuel!* Smart choices keep explorers going strong!"
      }
    }
  },
  {
    key: "bedtime",
    habitSlugs: ["bedtime_rest"],
    learningTags: ["social", "feelings"],
    interestTags: ["stars", "space", "moon", "music", "cozy"],
    phases: ["bedtime", "evening"],
    matchTokens: ["bedtime", "sleep", "rest", "pajama", "bedtime_rest", "sleep_on_time", "wp_bedtime"],
    category: "bedtime",
    timeWindow: "Bedtime",
    targetAction: "Bedtime wind-down",
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: "bedtime",
    copy: {
      pre_reader: {
        title: "Cozy Pajama Time!",
        safeTitle: "Cozy Pajama Time!",
        description: "Put on your comfy pajamas and take 3 slow, calm breaths!",
        petCheer: "*Soft yawn!* Cozy rest helps heroes grow!"
      },
      early: {
        title: "Starlight Wind-Down Ready",
        safeTitle: "Starlight Wind-Down Ready",
        description: "Slip into pajamas, dim the lights, and settle in for peaceful rest!",
        petCheer: "*Twinkle cheer!* Ready for calm, restful dreams!"
      },
      independent: {
        title: "Twilight Recharge Routine",
        safeTitle: "Twilight Recharge Routine",
        description: "Finish your evening checklist, put screens away early, and recharge for tomorrow!",
        petCheer: "*Recharge complete!* Great rest builds tomorrow's strength!"
      }
    }
  },
  {
    key: "math",
    habitSlugs: ["reading_homework"],
    learningTags: ["math", "numbers", "counting", "geometry", "shapes"],
    interestTags: ["space", "robots", "puzzles", "coding", "dinosaurs", "sports"],
    phases: ["afternoon", "morning", "evening"],
    matchTokens: ["math", "number", "count", "puzzle", "shape", "geometry"],
    category: "learning",
    timeWindow: "Afternoon",
    targetAction: "Practice numbers",
    coinReward: 30,
    pointReward: 20,
    xpReward: 45,
    icon: "calculate",
    copy: {
      pre_reader: {
        title: "Count-to-5 Treasure Hunt!",
        safeTitle: "Count-to-5 Treasure Hunt!",
        description: "Find and count 5 matching things around the room out loud!",
        petCheer: "*1-2-3-4-5!* Awesome counting, hero!"
      },
      early: {
        title: "Number Explorer Challenge",
        safeTitle: "Number Explorer Challenge",
        description: "Count 10 objects or solve 3 fun number puzzles to boost your math power!",
        petCheer: "*Brain boost!* Your number skills are leveling up!"
      },
      independent: {
        title: "Math Trailblazer Sprint",
        safeTitle: "Math Trailblazer Sprint",
        description: "Solve 5 mental math or pattern puzzles and check your own answers like a scientist!",
        petCheer: "*Sharp thinking!* You cracked those number challenges!"
      }
    }
  },
  {
    key: "move",
    habitSlugs: [],
    learningTags: ["movement", "active"],
    interestTags: ["sports", "dance", "music", "animals", "dinosaurs", "superheroes"],
    phases: ["afternoon", "morning", "evening"],
    matchTokens: ["exercise", "workout", "stretch", "jump", "move", "dance"],
    category: "active",
    timeWindow: "Anytime",
    targetAction: "Stretch and move",
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: "directions_run",
    copy: {
      pre_reader: {
        title: "Big Hero Wiggle!",
        safeTitle: "Big Hero Wiggle!",
        description: "Reach your hands up high and do 5 happy hops in place!",
        petCheer: "*Hop hop!* Look at that big hero energy!"
      },
      early: {
        title: "Hero Stretch & Jump",
        safeTitle: "Hero Stretch & Jump",
        description: "Do 8 jumping jacks and a tall sky stretch to wake up your energy!",
        petCheer: "*Turbo cheer!* Awesome movement power!"
      },
      independent: {
        title: "Agility Warm-Up Circuit",
        safeTitle: "Agility Warm-Up Circuit",
        description: "Complete 12 jumping jacks, 5 balance holds, and a full-body stretch circuit!",
        petCheer: "*Strong finish!* Your agility is leveled up!"
      }
    }
  },
  {
    key: "kindness",
    habitSlugs: [],
    learningTags: ["social", "feelings", "emotion", "kindness"],
    interestTags: ["art", "drawing", "music", "family", "pets", "animals"],
    phases: ["morning", "afternoon", "evening"],
    matchTokens: ["kind", "share", "help", "thank", "gentle", "feeling"],
    category: "active",
    timeWindow: "Anytime",
    targetAction: "Practice kindness",
    coinReward: 25,
    pointReward: 15,
    xpReward: 35,
    icon: "volunteer_activism",
    copy: {
      pre_reader: {
        title: "Big Smile Helper!",
        safeTitle: "Big Smile Helper!",
        description: "Give someone a kind high-five or say thank you today!",
        petCheer: "*Warm cheer!* Kindness makes everyone smile!"
      },
      early: {
        title: "Kindness Beacon Helper",
        safeTitle: "Kindness Beacon Helper",
        description: "Share a kind word or helpful hand with someone in your family!",
        petCheer: "*Warm glow!* That kindness brightened the day!"
      },
      independent: {
        title: "Kindness Leadership Act",
        safeTitle: "Kindness Leadership Act",
        description: "Notice one way to help someone at home without being asked and follow through!",
        petCheer: "*True leader!* Thoughtful actions make a real difference!"
      }
    }
  }
];

/**
 * @param {FallbackMicroQuestParams} [params]
 * @returns {{ success: boolean, quests: FallbackMicroQuest[], generatedAt: string }}
 */
export function buildFallbackMicroQuests(params = {}) {
  const safeParams = params && typeof params === "object" ? params : {};
  const readingLevel = resolveFallbackReadingLevel(safeParams);
  const avoidTopics = normalizeList(safeParams.avoidTopics);
  const focusHabits = normalizeList(safeParams.focusHabits).map((h) => h.toLowerCase());
  const focusAreas = normalizeList(safeParams.focusAreas).map(normalizeToken).filter(Boolean);
  const learningGaps = normalizeList(safeParams.learningGaps).map(normalizeToken).filter(Boolean);
  const interests = normalizeList(safeParams.interests).filter(
    (interest) => !matchesFallbackAvoidTopic(interest, avoidTopics)
  );
  const interestsNorm = interests.map(normalizeToken).filter(Boolean);
  const timePhase = typeof safeParams.timePhase === "string" ? safeParams.timePhase.trim().toLowerCase() : "";
  const completedNorm = [
    ...normalizeList(safeParams.completedHabits),
    ...normalizeList(safeParams.completedTaskIds)
  ].map(normalizeToken).filter(Boolean);

  const hasPersonalization =
    focusHabits.length > 0 ||
    focusAreas.length > 0 ||
    learningGaps.length > 0 ||
    interestsNorm.length > 0 ||
    Boolean(timePhase);

  const isCompleted = (tpl) =>
    completedNorm.length > 0 &&
    completedNorm.some((done) =>
      tpl.matchTokens.some((tok) => {
        const normTok = normalizeToken(tok);
        return normTok && (done.includes(normTok) || normTok.includes(done));
      })
    );

  const renderCandidate = (tpl, now, weaveInterest) => {
    const tierCopy = tpl.copy[readingLevel] || tpl.copy.early;
    const rawTitle = matchesFallbackAvoidTopic(tierCopy.title, avoidTopics)
      ? tierCopy.safeTitle
      : tierCopy.title;
    let description = tierCopy.description;
    if (weaveInterest && interests.length > 0 && !matchesFallbackAvoidTopic(interests[0], avoidTopics)) {
      const fav = interests[0];
      description =
        readingLevel === "pre_reader"
          ? `${description} Pretend it is a ${fav} game!`
          : `${description} Add a fun ${fav} twist!`;
    }
    return {
      id: `ai_quest_${tpl.key}_${now}`,
      title: rawTitle,
      description,
      category: tpl.category,
      timeWindow: tpl.timeWindow,
      targetAction: tpl.targetAction,
      coinReward: tpl.coinReward,
      pointReward: tpl.pointReward,
      xpReward: tpl.xpReward,
      petCheer: tierCopy.petCheer,
      icon: tpl.icon
    };
  };

  const isSafeQuest = (quest, tplKey = "") => {
    if (avoidTopics.length === 0) return true;
    const combined = `${tplKey} ${quest.title} ${quest.description} ${quest.targetAction} ${quest.petCheer} ${quest.category}`;
    return !matchesFallbackAvoidTopic(combined, avoidTopics);
  };

  const now = Date.now();
  const scored = FALLBACK_TEMPLATES.map((tpl, idx) => {
    let score = 0;
    if (hasPersonalization) {
      if (focusHabits.some((slug) => tpl.habitSlugs.includes(slug))) {
        score += 15;
      }
      if (
        learningGaps.some((gap) =>
          tpl.learningTags.some((tag) => gap.includes(tag) || tag.includes(gap))
        )
      ) {
        score += 12;
      }
      if (
        focusAreas.some((fa) =>
          tpl.matchTokens.some((tok) => {
            const normTok = normalizeToken(tok);
            return normTok && (fa.includes(normTok) || normTok.includes(fa));
          })
        )
      ) {
        score += 8;
      }
      if (
        interestsNorm.some((interest) =>
          tpl.interestTags.some((tag) => interest.includes(tag) || tag.includes(interest))
        )
      ) {
        score += 6;
      }
      if (timePhase && tpl.phases.includes(timePhase)) {
        score += tpl.phases[0] === timePhase ? 5 : 2;
      }
    }
    return { tpl, score, idx, completed: isCompleted(tpl) };
  });

  scored.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (b.score !== a.score) return b.score - a.score;
    return a.idx - b.idx;
  });

  const quests = [];
  for (const entry of scored) {
    if (quests.length >= 3) break;
    const weaveInterest = quests.length === 0 && interests.length > 0;
    const candidate = renderCandidate(entry.tpl, now, weaveInterest);
    if (isSafeQuest(candidate, entry.tpl.key)) {
      quests.push(candidate);
    }
  }

  // Safety net if almost every template matched parent avoidTopics
  const ultraSafeBackups = [
    {
      id: `ai_quest_safe_1_${now}`,
      title: readingLevel === "pre_reader" ? "Hero Smile Check!" : "Hero Calm Moment",
      description: "Take three gentle breaths and share a happy smile!",
      category: "active",
      timeWindow: "Anytime",
      targetAction: "Take calm breaths",
      coinReward: 20,
      pointReward: 10,
      xpReward: 30,
      petCheer: "*Gentle cheer!* Way to stay calm and bright!",
      icon: "star"
    },
    {
      id: `ai_quest_safe_2_${now}`,
      title: readingLevel === "pre_reader" ? "High-Five Hero!" : "Helpful Hand Check",
      description: "Offer a cheerful high-five or kind helping hand today!",
      category: "active",
      timeWindow: "Anytime",
      targetAction: "Give a high-five",
      coinReward: 20,
      pointReward: 10,
      xpReward: 30,
      petCheer: "*High five!* You are an awesome hero!",
      icon: "star"
    },
    {
      id: `ai_quest_safe_3_${now}`,
      title: readingLevel === "pre_reader" ? "Tall Hero Reach!" : "Sky Reach Pause",
      description: "Stand tall, reach for the sky, and celebrate your effort!",
      category: "active",
      timeWindow: "Anytime",
      targetAction: "Stand tall",
      coinReward: 20,
      pointReward: 10,
      xpReward: 30,
      petCheer: "*Big cheer!* So tall and strong!",
      icon: "star"
    }
  ];
  for (const backup of ultraSafeBackups) {
    if (quests.length >= 3) break;
    if (isSafeQuest(backup)) {
      quests.push(backup);
    }
  }

  return {
    success: true,
    quests,
    generatedAt: new Date(now).toISOString()
  };
}
