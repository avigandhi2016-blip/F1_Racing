# **Racing Game – Product Specification Document**
### Version 1.0  
### Audience: Software Engineers, UI/UX Engineers, AI Agents  
### Author: Avi  
### Last Updated: July 26, 2026  
### Location: Sugar Land, TX  

---

# **1. Introduction**
This document defines the complete product specification for a realistic Formula‑style racing game featuring:

- 7 selectable F1 teams  
- 14 cars per race (players + AI)  
- 9 tracks ranked by difficulty  
- Realistic physics  
- A broadcast‑style replay system  
- Split‑screen multiplayer  
- Full HUD  
- Multiple camera views  
- No boosts, no unrealistic mechanics  

This specification is intended for development teams building gameplay systems, UI/UX flows, physics, AI, and replay logic.

---

# **2. Game Overview**
The game is a **realistic racing simulator** with arcade‑friendly controls.  
Key pillars:

- **Realism:** No boosts, no slow‑motion, no gimmicks.  
- **Competition:** 14 cars per race, 5 laps per track.  
- **Replay:** Chronological highlight reel with HUD.  
- **Accessibility:** Keyboard controls for 1P and 2P.  
- **Performance:** Lightweight systems optimized for smooth gameplay.

---

# **3. Teams & Drivers**

Players choose one of **7 F1 teams**, each with **two drivers**.  
AI bots **never** use the same driver(s) as the player(s).

### **Team & Driver List**
| Team | Driver 1 | Driver 2 |
|------|----------|----------|
| Mercedes | George Russell | Kimi Antonelli |
| Ferrari | Charles Leclerc | Lewis Hamilton |
| McLaren | Lando Norris | Oscar Piastri |
| Red Bull | Max Verstappen | Isack Hadjar |
| Racing Bull | Liam Lawson | Arvid Lindblad |
| Alpine | Pierre Gasly | Franco Colapinto |
| Haas | Esteban Ocon | Oliver Bearman |

### **Asset Requirements**
- All car models must be **original**, non‑copyrighted designs.  
- Team logos must be **stylized**, not replicas of real F1 logos.  
- Driver portraits must be **original art**, not real photos.

---

# **4. Tracks**
There are **9 tracks**, ordered from easiest to hardest:

1. Austria  
2. Italy  
3. Belgium  
4. Spain  
5. England  
6. USA  
7. Japan  
8. Canada  
9. Monaco  

### **Track Requirements**
- Each track must include:
  - Start line  
  - Finish line  
  - 5 laps  
  - Minimum 3‑minute total race time at top speed  
- Track geometry must support:
  - Racing line spline  
  - Checkpoints  
  - AI pathing  
  - Camera anchor points  

---

# **5. Race Setup**

### **Total Cars**
- Always **14 cars** on track.

### **Game Modes**
#### **1 Player Mode**
- Player uses **arrow keys + Shift**  
- 13 AI bots  
- AI bots cannot use the player’s chosen driver  

#### **2 Player Mode (Split‑Screen)**
- Player 1 uses **WASD + C**  
- Player 2 uses **arrow keys + Shift**  
- 12 AI bots  
- AI bots cannot use either player’s chosen drivers  

### **Starting Grid**
- Randomized or track‑defined grid positions  
- Players always start in competitive positions (not last)

---

# **6. Control Scheme**

### **Player 1 (WASD + C)**
- **W** – Accelerate  
- **A** – Turn left  
- **S** – Brake / Reverse  
- **D** – Turn right  
- **C** – Switch camera view  

### **Player 2 (Arrow Keys + Shift)**
- **↑** – Accelerate  
- **←** – Turn left  
- **↓** – Brake / Reverse  
- **→** – Turn right  
- **Shift** – Switch camera view  

### **Input Requirements**
- Input must be sampled every frame  
- Camera switch must be edge‑triggered (not held)  
- Controls must be remappable in future versions  

---

# **7. Camera Views**
Players can switch between **4 camera views**:

1. Cockpit  
2. Roof  
3. Bird’s‑Eye  
4. Back‑of‑Car  

### **Camera System Requirements**
- Smooth transitions (lerp)  
- Independent cameras for split‑screen  
- Camera anchor points defined per car model  
- Replay camera uses same system  

---

# **8. HUD (Heads-Up Display)**

### **HUD Elements**
- Speedometer  
- Lap counter  
- Position  
- Section mini‑map  
- Nearby cars indicator  
- Mini‑leaderboard  
- Highlighted top‑speed number during top‑speed moments  

### **HUD Requirements**
- HUD must remain visible during replay  
- HUD must scale for split‑screen  
- HUD must not obstruct critical gameplay visuals  

---

# **9. Car Physics & AI**

### **Physics Requirements**
- Realistic F1‑style physics:
  - Engine torque curve  
  - Aerodynamic drag  
  - Downforce  
  - Tire friction curves  
  - Suspension model  
- No boosts  
- No unrealistic drifting  
- No slow‑motion  

### **AI Requirements**
- 12–13 AI bots depending on mode  
- AI must:
  - Follow racing line  
  - Attempt overtakes  
  - Defend position  
  - Make occasional realistic mistakes (spin‑offs)  
- AI must never use player‑selected drivers  

---

# **10. Replay System**

### **Replay Duration**
- Always **1 minute**

### **Replay Content**
Replay shows **key moments only**, in **exact chronological order**:

- Spin‑offs  
- Top‑speed hits  
- Winning overtakes  
- Close battles  
- Finish line moment  

### **Replay Ordering**
- Player 1 moments first  
- Player 2 moments second  
- AI moments never shown  

### **Replay Behavior**
- Full HUD visible  
- Normal speed only  
- Camera switching allowed  
- Engine sounds + crowd cheering  
- No music  
- No slow‑motion  

### **Replay Ending**
Replay ends with:
- Finishing positions  
- Total race time  

### **Stats NOT shown in replay**
(These appear only on results screen)
- Fastest lap  
- Average speed  
- Overtake count  
- Spin‑off count  

---

# **11. Results Screen**

### **Displayed Stats**
- Finishing positions  
- Total race time  
- Fastest lap  
- Average speed  
- Overtake count  
- Spin‑off count  

### **UI Requirements**
- Clean table layout  
- Team colors applied  
- Driver portraits displayed (original art)  
- Works in 1P and 2P modes  

---

# **12. Audio Design**

### **Audio Requirements**
- Engine sounds  
- Tire skid sounds  
- Collision sounds  
- Crowd cheering  
- No background music during race or replay  

### **Replay Audio**
- Engine sounds preserved  
- Cheering triggered on key moments  

---

# **13. Performance Requirements**

- Replay system must use **event snapshots**, not full video recording  
- AI must be lightweight  
- Physics must run at fixed timestep  
- Split‑screen must maintain stable framerate  
- Tracks must be optimized for rendering  

---

# **14. Non-Copyrighted Assets**

### **Requirements**
- All car models must be original  
- All team logos must be original  
- All driver portraits must be original  
- No real-world branding  
- No real-world copyrighted images  

---

# **15. Appendix: Technical Design**

### **Core Systems**
- Input Manager  
- Physics Engine  
- AI Driver Controller  
- Replay Manager  
- HUD Manager  
- Camera Controller  
- Track Manager  
- Race State Manager  

### **Replay Event Types**
- `SPIN_OFF`  
- `TOP_SPEED`  
- `OVERTAKE`  
- `CLOSE_BATTLE`  
- `FINISH_LINE`  

### **Data Structures**
- `CarState`  
- `RaceState`  
- `ReplayEvent`  
- `TrackData`  
- `TeamData`  
- `DriverData`  

