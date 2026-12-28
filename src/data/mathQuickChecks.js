// One quick question at a time next to each PhET game of the Math Lab (src/views/MathLabView.js).
// The Android app reads these too (scripts/android/export-contract.mjs).
export const MATH_QUICK_CHECKS = Object.freeze({
  'number-play': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: 'Count the blocks with {{companion}}: 🟦 🟦 🟦 🟦. How many blocks?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Touch each block as you count with {{companion}}: 1, 2, 3, 4!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'Count the cosmic stars: ⭐ ⭐ ⭐ ⭐ ⭐. How many stars?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: 'Point to each star from left to right: 1, 2, 3, 4, 5!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which number comes right after 4?',
        options: ['3', '5', '6'],
        answer: 1,
        hint: 'Count up from 1: 1, 2, 3, 4, 5!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'A friendly dinosaur found 2 shiny pebbles and 1 more pebble. How many pebbles?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: 'Count them together: 1, 2, 3 pebbles!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: 'Count the stars with {{companion}}: ⭐⭐⭐⭐⭐⭐⭐. How many stars?',
        options: ['6', '7', '8'],
        answer: 1,
        hint: 'Touch and count each star from left to right: 1, 2, 3, 4, 5, 6, 7!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which number comes right after 14?',
        options: ['13', '15', '16'],
        answer: 1,
        hint: 'Count up from 12: 12, 13, 14, 15!'
      },
      {
        standard: 'K.CC.B.5',
        question: '{{companion}} stacked 10 blocks and added 2 more. How many blocks now?',
        options: ['11', '12', '13'],
        answer: 1,
        hint: 'Start at 10 and count 2 more: 11, 12!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'A dragon guarded 11 gems and found 1 more. How many gems?',
        options: ['10', '12', '13'],
        answer: 1,
        hint: 'One more than 11 is 12!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.CC.B.5',
        question: '{{companion}} lined up 2 rows of 9 blocks. How many blocks in all?',
        options: ['16', '18', '20'],
        answer: 1,
        hint: 'Doubles: 9 + 9 = 18 blocks!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'A rocket mission counts 18 stars and spots 2 more. What is the total?',
        options: ['19', '20', '21'],
        answer: 1,
        hint: 'Start at 18 and count up 2: 19, 20!'
      },
      {
        standard: 'K.CC.A.3',
        question: 'Which numeral matches "nineteen"?',
        options: ['91', '19', '18'],
        answer: 1,
        hint: 'Nineteen is 1 ten and 9 ones: 19!'
      },
      {
        standard: 'K.CC.B.5',
        question: 'A dinosaur footprint trail has 15 prints, then 4 more appear. How many prints?',
        options: ['18', '19', '20'],
        answer: 1,
        hint: 'Add 15 + 4 = 19!'
      }
    ])
  }),
  'make-a-ten': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: 'Help {{companion}} make 10! 8 + ? = 10.',
        options: ['1', '2', '3'],
        answer: 1,
        hint: 'Start at 8 and count up to 10: 9, 10 — that is 2 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 2 + 2?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Hold up 2 fingers and add 2 more!'
      },
      {
        standard: 'K.OA.A.4',
        question: 'A rocket has 9 stars and needs 10 to launch. How many more stars?',
        options: ['2', '1', '3'],
        answer: 1,
        hint: '9 + 1 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: '2 puppies play and 1 more joins. How many puppies now?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: '2 + 1 = 3!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: '6 + ? = 10. Help {{companion}} find the number that makes 10!',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Start at 6 and count up to 10: 7, 8, 9, 10 — that is 4 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 3 + 2?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: 'Hold up 3 fingers and add 2 more!'
      },
      {
        standard: 'K.OA.A.4',
        question: '7 moon rocks plus how many more make 10?',
        options: ['2', '3', '4'],
        answer: 1,
        hint: 'Count up from 7 to 10: 8, 9, 10 — 3 more!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'A friendly dragon has 4 coins and finds 1 more. How many coins?',
        options: ['4', '5', '6'],
        answer: 1,
        hint: '4 + 1 = 5!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.OA.A.4',
        question: '{{companion}} has 3 counters. How many more make a full 10-frame?',
        options: ['6', '7', '8'],
        answer: 1,
        hint: '3 + 7 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'Quick mental math! What is 10 - 4?',
        options: ['5', '6', '7'],
        answer: 1,
        hint: 'Think make-a-ten: 4 + 6 = 10, so 10 - 4 = 6!'
      },
      {
        standard: 'K.OA.A.4',
        question: 'A space station has 4 solar panels and needs 10 total. How many more?',
        options: ['5', '6', '7'],
        answer: 1,
        hint: '4 + 6 = 10!'
      },
      {
        standard: 'K.OA.A.5',
        question: 'What is 9 - 5?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: '5 + 4 = 9, so 9 - 5 = 4!'
      }
    ])
  }),
  'number-compare': Object.freeze({
    easy: Object.freeze([
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🟦🟦🟦🟦 and 🟦🟦 with {{companion}}. Which group has more?',
        options: ['4 blocks', '2 blocks', 'Equal'],
        answer: 0,
        hint: '4 is bigger than 2, so 4 blocks has more!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is bigger: 5 or 2?',
        options: ['2', '5', 'Same'],
        answer: 1,
        hint: '5 comes after 2 when you count!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🚀🚀🚀 and 🚀. Which group has MORE rockets?',
        options: ['3 rockets', '1 rocket', 'Equal'],
        answer: 0,
        hint: '3 rockets is more than 1 rocket!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🐸🐸🐸 and 🐸🐸. Which group has more frogs?',
        options: ['3 frogs', '2 frogs', 'Equal'],
        answer: 0,
        hint: '3 is one more than 2!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: 'K.CC.C.6',
        question: 'Compare 🍎🍎🍎🍎🍎 and 🍎🍎🍎 with {{companion}}. Which group has more?',
        options: ['5 apples', '3 apples', 'Equal'],
        answer: 0,
        hint: '5 is bigger than 3, so 5 apples has more!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is greater: 9 or 6?',
        options: ['6', '9', 'Same'],
        answer: 1,
        hint: '9 comes after 6 when you count!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'One planet has 8 moons and another has 5 moons. Which number is greater?',
        options: ['5', '8', 'Same'],
        answer: 1,
        hint: '8 is greater than 5!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Compare 4 bugs and 7 bugs. Which group has FEWER?',
        options: ['4 bugs', '7 bugs', 'Equal'],
        answer: 0,
        hint: 'Fewer means less: 4 is less than 7!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: 'K.CC.C.7',
        question: '{{companion}} compares 48 and 84. Which number is greater?',
        options: ['48', '84', 'Equal'],
        answer: 1,
        hint: 'Compare the tens place first: 8 tens is greater than 4 tens!'
      },
      {
        standard: 'K.CC.C.6',
        question: 'Which sum is greater: 7 + 5 or 6 + 4?',
        options: ['7 + 5', '6 + 4', 'Equal'],
        answer: 0,
        hint: '7 + 5 = 12 and 6 + 4 = 10, so 7 + 5 is greater!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Rocket A flew 63 miles and Rocket B flew 36 miles. Which flew farther?',
        options: ['Rocket A (63)', 'Rocket B (36)', 'Same distance'],
        answer: 0,
        hint: '63 has 6 tens while 36 has 3 tens!'
      },
      {
        standard: 'K.CC.C.7',
        question: 'Which number is smaller: 72 or 27?',
        options: ['72', '27', 'Equal'],
        answer: 1,
        hint: '2 tens (27) is smaller than 7 tens (72)!'
      }
    ])
  }),
  'fractions-intro': Object.freeze({
    easy: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} cut a sandwich into 2 equal halves. How many equal parts?',
        options: ['1', '2', '4'],
        answer: 1,
        hint: 'Two halves make 2 equal parts!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'How many tens are in the number 20?',
        options: ['1', '2', '20'],
        answer: 1,
        hint: 'Count by tens: 10, 20 — that is 2 tens!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A star tray has 2 rows of 2 stars. How many stars in all?',
        options: ['3', '4', '5'],
        answer: 1,
        hint: 'Add both rows: 2 + 2 = 4 stars!'
      }
    ]),
    medium: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} has a tray with 2 rows of 3 equal slices. How many slices in total?',
        options: ['5', '6', '8'],
        answer: 1,
        hint: 'Add 3 + 3 to count both rows!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'In the number 240, how many hundreds are there?',
        options: ['2', '4', '0'],
        answer: 0,
        hint: 'Look at the first digit on the left — the hundreds place!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A space grid has 3 rows of 2 planets. How many planets altogether?',
        options: ['5', '6', '8'],
        answer: 1,
        hint: 'Add 2 + 2 + 2 = 6 planets!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A dragon cave has 2 rows of 4 gems. How many gems total?',
        options: ['6', '8', '10'],
        answer: 1,
        hint: 'Add 4 + 4 = 8 gems!'
      }
    ]),
    hard: Object.freeze([
      {
        standard: '2.OA.C.4',
        question: '{{companion}} arranged 4 rows of 5 blocks. How many blocks in the array?',
        options: ['15', '20', '25'],
        answer: 1,
        hint: 'Skip-count by 5s four times: 5, 10, 15, 20!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'In the number 583, what value does the 8 represent?',
        options: ['8 ones', '8 tens (80)', '8 hundreds (800)'],
        answer: 1,
        hint: 'Hundreds | Tens | Ones — the 8 is in the tens place!'
      },
      {
        standard: '2.OA.C.4',
        question: 'A galaxy map has 3 rows of 5 stars. How many stars are on the map?',
        options: ['12', '15', '18'],
        answer: 1,
        hint: 'Add 5 + 5 + 5 = 15 stars!'
      },
      {
        standard: '2.NBT.A.1',
        question: 'How many hundreds are in 400?',
        options: ['4', '40', '400'],
        answer: 0,
        hint: 'Four bundles of 100 make 400!'
      }
    ])
  })
});
