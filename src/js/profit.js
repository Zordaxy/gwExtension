import { Ordinal } from "data/ordinal";
import { Settings } from "js/settings";

export const Profit = {
  perDay(itemId, profit) {
    const hours = Ordinal.get(itemId)?.hours;
    return Number.isFinite(profit) && Number.isFinite(hours) && hours > 0
      ? profit * Math.min(100 / hours, 12)
      : null;
  },

  requiredPerDay() {
    return Settings.multiplyRequiredProfit
      ? Settings.requiredDailyProfit * Settings.requiredProfitMultiplier
      : Settings.requiredDailyProfit;
  },
};
