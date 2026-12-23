/**
 * GermBustersGame.js
 * 
 * Fast-paced whack-a-mole style reflex game for Little Hero Adventures.
 * Playful sugar bugs and tartar critters pop up from tooth burrows.
 * Tapping them cleanses them with sudsy bubbles and sparkles!
 * The child's active pet mascot cheers along with clean smile power.
 * 
 * Complies strictly with the Explorer Palette:
 * #09141e Midnight Slate, #10b981 Emerald, #00d2d3 Cyan, #f59e0b Solar Amber, #ffb961 Warm Amber.
 * ZERO pink or purple.
 */

import { Sound } from '../audio/sfx.js';
import { BaseArcadeGame } from './BaseArcadeGame.js';

export class GermBustersGame extends BaseArcadeGame {
  constructor(canvas, options = {}) {
    super(canvas, options, {
      maxDt: 0.1,
      ariaLabel: 'Germ Busters game. Press number keys 1 through 6 to whack burrows, or use Arrow keys to choose a burrow and Space or Enter to whack.'
    });

    // Round timer & stats
    this.timeLeft = this.getDifficultyConfig().roundTime;
    this.score = 0;
    this.bugsBopped = 0;
    this.streak = 0;
    this.maxStreak = 0;

    // 6 Tooth Burrows (2 rows x 3 columns)
    this.burrows = [];
    this.initBurrows();

    // Spawning control
    this.spawnTimer = 0;

    // Active Pet Mascot state
    this.mascotBounce = 0;
    this.mascotCheerTimer = 0;

    // Keyboard burrow selection (0-5 in 2x3 grid)
    this.selectedBurrowIndex = 0;

    // Event binding
    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.bindEvents();
  }

  getDifficultyConfig(tier = this.difficulty) {
    if (tier === 'easy') {
      return {
        roundTime: 40,
        spawnInterval: 1.6,
        maxSimultaneous: 1,
        durations: { golden: 2.5, cavity: 2.8, tartar: 3.0 }
      };
    }
    if (tier === 'hard') {
      return {
        roundTime: 30,
        spawnInterval: 0.75,
        maxSimultaneous: 3,
        durations: { golden: 0.95, cavity: 1.25, tartar: 1.55 }
      };
    }
    return {
      roundTime: 30,
      spawnInterval: 1.1,
      maxSimultaneous: 2,
      durations: { golden: 1.4, cavity: 1.8, tartar: 2.2 }
    };
  }

  initBurrows() {
    const prevBugs = (this.burrows || []).map(b => b.bug);
    this.burrows = [];
    const cols = 3;
    const rows = 2;
    const arenaW = Math.min(this.width - 120, 480);
    const arenaH = this.height - 120;
    const startX = (this.width - arenaW) / 2 + 10;
    const startY = 80;
    const colSpacing = arenaW / (cols - 1);
    const rowSpacing = arenaH / (rows - 1);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = r * cols + c;
        this.burrows.push({
          id,
          x: startX + c * colSpacing,
          y: startY + r * rowSpacing,
          radius: 36,
          bug: prevBugs[id] || null,
          rippleTimer: 0
        });
      }
    }
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.initBurrows();
  }

  bindEvents() {
    if (!this.canvas) return;
    this.canvas.addEventListener('pointerdown', this.handlePointerDown, { passive: false });
    this.bindKeyboard(this.handleKeyDown);
  }

  unbindEvents() {
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    }
    super.unbindEvents();
  }

  handleKeyDown(e) {
    if (!this.running || this.paused || this.destroyed) return;
    const key = e.key;
    const code = e.code;

    // Direct number keys 1..6 whack the corresponding burrow
    if (key >= '1' && key <= '6') {
      if (e.preventDefault) e.preventDefault();
      this.whackBurrowByIndex(Number(key) - 1);
      return;
    }
    if (typeof code === 'string' && /^(Digit|Numpad)[1-6]$/.test(code)) {
      if (e.preventDefault) e.preventDefault();
      this.whackBurrowByIndex(Number(code.slice(-1)) - 1);
      return;
    }

    if (key === 'ArrowLeft' || code === 'ArrowLeft') {
      if (e.preventDefault) e.preventDefault();
      this.moveSelectedBurrow(-1, 0);
    } else if (key === 'ArrowRight' || code === 'ArrowRight') {
      if (e.preventDefault) e.preventDefault();
      this.moveSelectedBurrow(1, 0);
    } else if (key === 'ArrowUp' || code === 'ArrowUp') {
      if (e.preventDefault) e.preventDefault();
      this.moveSelectedBurrow(0, -1);
    } else if (key === 'ArrowDown' || code === 'ArrowDown') {
      if (e.preventDefault) e.preventDefault();
      this.moveSelectedBurrow(0, 1);
    } else if (key === ' ' || code === 'Space' || key === 'Enter' || code === 'Enter') {
      if (e.target && e.target.tagName === 'BUTTON') return;
      if (e.preventDefault) e.preventDefault();
      this.whackBurrowByIndex(this.selectedBurrowIndex);
    }
  }

  moveSelectedBurrow(dx, dy) {
    const cols = 3;
    const rows = 2;
    const curRow = Math.floor(this.selectedBurrowIndex / cols);
    const curCol = this.selectedBurrowIndex % cols;
    const nextRow = (curRow + dy + rows) % rows;
    const nextCol = (curCol + dx + cols) % cols;
    this.selectedBurrowIndex = nextRow * cols + nextCol;
  }

  whackBurrowByIndex(index) {
    if (!this.running || this.paused || this.destroyed) return false;
    const b = this.burrows[index];
    if (!b) return false;
    this.selectedBurrowIndex = index;
    if (b.bug && b.bug.state !== 'whacked') {
      this.whackBug(b);
      return true;
    }
    b.rippleTimer = 0.4;
    Sound.chirp();
    if (!this.toddlerMode) {
      this.streak = 0;
    }
    return false;
  }

  handlePointerDown(e) {
    if (!this.running || this.paused) return;
    if (e && e.preventDefault) e.preventDefault();

    const { x: touchX, y: touchY } = this.getCanvasCoords(e);
    this.checkHit(touchX, touchY);
  }

  checkHit(x, y) {
    let hitAny = false;

    for (let i = 0; i < this.burrows.length; i++) {
      const b = this.burrows[i];
      // Generous kid tap radius
      const dist = Math.hypot(x - b.x, y - b.y);
      if (dist <= b.radius * 1.35) {
        if (b.bug && b.bug.state !== 'whacked') {
          // HIT!
          hitAny = true;
          this.whackBug(b);
          break;
        } else {
          // Tapped empty burrow - gentle ripple
          b.rippleTimer = 0.4;
          Sound.chirp();
        }
      }
    }

    if (!hitAny && !this.toddlerMode) {
      // Big kid mode: streak reset on complete miss outside burrows
      this.streak = 0;
    }
  }

  whackBug(burrow) {
    const bug = burrow.bug;
    bug.state = 'whacked';
    bug.timer = 0.35; // animation before disappears
    this.bugsBopped++;
    this.score += bug.points;
    this.streak++;
    if (this.streak > this.maxStreak) this.maxStreak = this.streak;

    this.mascotCheerTimer = 0.8;
    Sound.pop();
    this.spawnBubbles(burrow.x, burrow.y - 20, bug.color || '#00d2d3', 14);

    if (this.options.onScoreUpdate) {
      this.options.onScoreUpdate(this.score, this.streak);
    }

    // Dynamic companion cheer on milestones
    if (this.streak === 5) {
      if (this.options.onVoiceCheer) this.options.onVoiceCheer("Sugar bugs banished! Clean smile power!");
    } else if (this.streak === 10) {
      if (this.options.onVoiceCheer) this.options.onVoiceCheer("Super Bop Streak! Your smile sparkles!");
    } else if (this.bugsBopped === 15) {
      if (this.options.onVoiceCheer) this.options.onVoiceCheer("So clean and bright! Champion buster!");
    }
  }

  spawnBubbles(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x,
        y,
        vx: (Math.random() - 0.5) * 110,
        vy: -40 - Math.random() * 80,
        color: color || '#00d2d3',
        size: 3 + Math.random() * 5,
        alpha: 1,
        life: 0.5 + Math.random() * 0.3
      });
    }
  }

  restart() {
    this.timeLeft = this.getDifficultyConfig().roundTime;
    this.score = 0;
    this.bugsBopped = 0;
    this.streak = 0;
    this.burrows.forEach(b => { b.bug = null; b.rippleTimer = 0; });
    this.particles = [];
    this.spawnTimer = 0;

    this.resetLoop();
  }

  update(dt) {
    // Round countdown
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft <= 0) {
      this.endGame();
      return;
    }

    // Mascot animation
    this.mascotBounce += dt * 3;
    if (this.mascotCheerTimer > 0) {
      this.mascotCheerTimer -= dt;
    }

    // Spawn sugar bugs
    this.spawnTimer += dt;
    const interval = this.getDifficultyConfig().spawnInterval;
    if (this.spawnTimer > interval) {
      this.spawnTimer = 0;
      this.trySpawnBug();
    }

    // Update active bugs in burrows
    this.burrows.forEach(b => {
      if (b.rippleTimer > 0) b.rippleTimer -= dt;

      if (b.bug) {
        const bug = b.bug;
        if (bug.state === 'rising') {
          bug.popProgress = Math.min(1, bug.popProgress + dt * 4);
          if (bug.popProgress >= 1) {
            bug.state = 'idle';
            bug.timer = bug.duration;
          }
        } else if (bug.state === 'idle') {
          bug.timer -= dt;
          if (bug.timer <= 0) {
            bug.state = 'sinking';
          }
        } else if (bug.state === 'sinking') {
          bug.popProgress = Math.max(0, bug.popProgress - dt * 3.5);
          if (bug.popProgress <= 0) {
            b.bug = null;
          }
        } else if (bug.state === 'whacked') {
          bug.timer -= dt;
          bug.popProgress = Math.max(0, bug.popProgress - dt * 2.5);
          if (bug.timer <= 0) {
            b.bug = null;
          }
        }
      }
    });

    // Update bubbles particles
    this.updateParticles(dt);
  }

  trySpawnBug() {
    const emptyBurrows = this.burrows.filter(b => !b.bug);
    if (emptyBurrows.length === 0) return;

    // Pick simultaneous burrows based on difficulty tier
    const diffConfig = this.getDifficultyConfig();
    let countToSpawn = 1;
    if (this.difficulty === 'hard') {
      if (emptyBurrows.length >= 3 && Math.random() < 0.4) {
        countToSpawn = 3;
      } else if (emptyBurrows.length >= 2 && Math.random() < 0.7) {
        countToSpawn = 2;
      }
    } else if (!this.toddlerMode && emptyBurrows.length >= 3) {
      countToSpawn = Math.random() > 0.6 ? 2 : 1;
    }
    const shuffled = [...emptyBurrows].sort(() => Math.random() - 0.5);

    for (let i = 0; i < Math.min(countToSpawn, shuffled.length); i++) {
      const b = shuffled[i];
      const roll = Math.random();

      let typeData;
      if (roll < 0.2) {
        // Golden Starlight Bug (rare bonus)
        typeData = {
          name: 'Golden Bug',
          emoji: '✨',
          subEmoji: '🌟',
          color: '#f59e0b',
          points: 50,
          duration: diffConfig.durations.golden
        };
      } else if (roll < 0.55) {
        // Sneaky Cavity Critter (cyan/slate)
        typeData = {
          name: 'Cavity Critter',
          emoji: '👾',
          subEmoji: '🦷',
          color: '#00d2d3',
          points: 20,
          duration: diffConfig.durations.cavity
        };
      } else {
        // Sticky Tartar Bug (amber)
        typeData = {
          name: 'Tartar Bug',
          emoji: '🦠',
          subEmoji: '🫧',
          color: '#ffb961',
          points: 10,
          duration: diffConfig.durations.tartar
        };
      }

      b.bug = {
        ...typeData,
        state: 'rising',
        popProgress: 0,
        timer: 0
      };
    }
  }

  endGame() {
    this.running = false;
    Sound.fanfare();
    if (this.options.onGameOver) {
      this.options.onGameOver(this.score, {
        won: this.bugsBopped > 0,
        cleared: this.bugsBopped > 0,
        bugsBopped: this.bugsBopped,
        maxStreak: this.maxStreak
      });
    }
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Bathroom / Clean Hygiene Arena background (#09141e Midnight Slate gradient)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, '#09141e');
    bgGrad.addColorStop(0.6, '#0d2436');
    bgGrad.addColorStop(1, '#11324a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Decorative suds bubbles floating in background
    ctx.fillStyle = 'rgba(0, 210, 211, 0.08)';
    for (let i = 0; i < 6; i++) {
      const bx = (this.width * 0.15 * i + 40) % this.width;
      const by = 40 + (i * 55) % (this.height - 80);
      ctx.beginPath();
      ctx.arc(bx, by, 18 + (i % 3) * 8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Render 6 Tooth Burrows
    this.burrows.forEach(b => {
      this.renderToothBurrow(ctx, b);
    });

    // 3. Render Bubbles Particles
    this.renderParticles(ctx);

    // 4. Render Cheering Active Pet Mascot in Corner
    this.renderMascot(ctx);

    // 5. HUD: Score, Timer, Streak
    this.renderHUD(ctx);
  }

  renderToothBurrow(ctx, b) {
    ctx.save();
    const cx = b.x;
    const cy = b.y;

    // Ripple if tapped empty
    if (b.rippleTimer > 0) {
      ctx.strokeStyle = '#00d2d3';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, b.radius + (0.4 - b.rippleTimer) * 40, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Tooth Burrow Pedestal (Pearly white rounded tooth top with dark slate base)
    // Shadow / crater hole
    ctx.fillStyle = '#061019';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 12, b.radius, b.radius * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Render Bug coming up out of the burrow
    if (b.bug) {
      const bug = b.bug;
      ctx.save();
      // Clip bug inside the burrow top
      ctx.beginPath();
      ctx.rect(cx - b.radius - 10, cy - b.radius * 1.8, (b.radius + 10) * 2, b.radius * 2.2);
      ctx.clip();

      const riseOffset = (1 - bug.popProgress) * 45;
      const bugY = cy - 10 + riseOffset;

      if (bug.state === 'whacked') {
        // Dizzy spinning retreat
        ctx.translate(cx, bugY);
        ctx.scale(1.2, 0.7);
        ctx.font = '34px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('💫', 0, 0);
      } else {
        // Bug body & funny face
        ctx.font = '36px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(bug.emoji, cx, bugY);

        if (bug.name === 'Golden Bug') {
          ctx.font = '16px sans-serif';
          ctx.fillText('✨', cx + 18, bugY - 14);
        }
      }
      ctx.restore();
    }

    // Front rim of tooth cavity (gleaming tooth crown in Explorer Palette)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.strokeStyle = b.id === this.selectedBurrowIndex ? '#f59e0b' : '#00d2d3';
    ctx.lineWidth = b.id === this.selectedBurrowIndex ? 3 : 2;
    ctx.beginPath();
    ctx.arc(cx, cy + 14, b.radius * 0.85, 0, Math.PI);
    ctx.stroke();

    // Burrow key badge (1-6) for keyboard play
    ctx.fillStyle = b.id === this.selectedBurrowIndex ? '#f59e0b' : '#0d2235';
    ctx.strokeStyle = b.id === this.selectedBurrowIndex ? '#fef3c7' : '#00d2d3';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy + 30, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = b.id === this.selectedBurrowIndex ? '#09141e' : '#00d2d3';
    ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(b.id + 1), cx, cy + 30);

    ctx.restore();
  }

  renderMascot(ctx) {
    ctx.save();
    // Mascot positioned in bottom-left
    const mx = 60;
    const isCheering = this.mascotCheerTimer > 0;
    const bounceY = isCheering ? Math.sin(performance.now() * 0.02) * 8 : Math.sin(this.mascotBounce) * 4;
    const my = this.height - 60 + bounceY;

    // Pedestal disk
    ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
    ctx.beginPath();
    ctx.ellipse(mx, this.height - 35, 34, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pet avatar
    if (this.petImage && this.petImage.complete && this.petImage.naturalWidth > 0) {
      ctx.drawImage(this.petImage, mx - 28, my - 28, 56, 56);
    } else {
      ctx.beginPath();
      ctx.arc(mx, my, 26, 0, Math.PI * 2);
      ctx.fillStyle = this.pet.color || '#10b981';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#00d2d3';
      ctx.stroke();

      ctx.font = '28px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.pet.emoji || '🐾', mx, my);
    }

    // Toothbrush wand in pet's hand
    ctx.font = '20px sans-serif';
    ctx.fillText('🪥', mx + 24, my - 12);

    if (isCheering) {
      ctx.fillStyle = '#ffb961';
      ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CLEAN!', mx, my - 34);
    }

    ctx.restore();
  }

  renderHUD(ctx) {
    const tierLabel = this.difficulty === 'easy'
      ? '👶 Toddler Mode'
      : (this.difficulty === 'hard' ? '⚡ Hard Mode' : '🚀 Big Kid');
    const modeLabel = this.streak >= 3
      ? `🔥 ${this.streak}x Combo!`
      : tierLabel;

    this.renderTopHud(ctx, {
      scoreText: `⭐ ${this.score}`,
      scorePill: {
        x: 16,
        y: 12,
        width: 120,
        height: 34,
        textX: 28,
        textY: 29
      },
      centerPill: {
        x: this.width / 2 - 55,
        y: 12,
        width: 110,
        height: 34,
        text: `⏱️ ${Math.ceil(this.timeLeft)}s`,
        textX: this.width / 2,
        textY: 29,
        textColor: this.timeLeft <= 5 ? '#f59e0b' : '#00d2d3',
        font: 'bold 15px "Plus Jakarta Sans", sans-serif',
        textAlign: 'center'
      },
      rightText: modeLabel,
      rightColor: this.streak >= 3 ? '#10b981' : '#00d2d3',
      rightY: 29
    });
  }
}
