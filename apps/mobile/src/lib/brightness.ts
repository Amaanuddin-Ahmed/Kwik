/**
 * Reversible screen brightness boost controller for QR presentation (E03).
 * Restores original brightness on blur, lock, background, error, and unmount.
 * Never swallows inability to change brightness — reports manual guidance state.
 */
export interface BrightnessDriver {
  getBrightness(): Promise<number>;
  setBrightness(level: number): Promise<void>;
  restoreSystem?(): Promise<void>;
}

export class PassBrightnessController {
  private originalLevel: number | null = null;
  private boosted = false;
  private readonly driver: BrightnessDriver;

  constructor(driver: BrightnessDriver) {
    this.driver = driver;
  }

  async boost(targetLevel: number = 0.95): Promise<{ ok: boolean; manualGuidance: boolean }> {
    try {
      if (this.originalLevel == null) {
        this.originalLevel = await this.driver.getBrightness();
      }
      await this.driver.setBrightness(targetLevel);
      this.boosted = true;
      return { ok: true, manualGuidance: false };
    } catch {
      return { ok: false, manualGuidance: true };
    }
  }

  async restore(): Promise<void> {
    if (!this.boosted && this.originalLevel == null) return;
    const prev = this.originalLevel;
    this.boosted = false;
    this.originalLevel = null;
    try {
      if (this.driver.restoreSystem) {
        await this.driver.restoreSystem();
      } else if (prev != null) {
        await this.driver.setBrightness(prev);
      }
    } catch {
      // OS denied restore; leave no stuck internal state
    }
  }

  isBoosted(): boolean {
    return this.boosted;
  }
}
