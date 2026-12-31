"use strict";

const DAY_MONTH_PATTERN = /^(\d{1,2})\s*[.,/\-\s]\s*(\d{1,2})\.?$/;

function parseDayMonth(value, name) {
    if (typeof value !== "string") {
        throw new Error(`${name} must be a string`);
    }

    const match = value.trim().match(DAY_MONTH_PATTERN);
    if (!match) {
        throw new Error(`${name} not valid (expected day.month without year): ${value}`);
    }

    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (month < 1 || month > 12) {
        throw new Error(`${name} contains an invalid month: ${value}`);
    }

    const maxDaysInMonth = new Date(2000, month, 0).getDate();
    if (day < 1 || day > maxDaysInMonth) {
        throw new Error(`${name} contains an invalid day for the month: ${value}`);
    }

    return [String(day).padStart(2, "0"), String(month).padStart(2, "0")];
}

async function getHeatingPeriodDates(adapter) {
    if (!adapter || !adapter.config) {
        throw new Error("Adapter configuration is unavailable");
    }

    let startRaw = adapter.config.FixHeatingPeriodStart;
    let endRaw = adapter.config.FixHeatingPeriodEnd;

    if (adapter.config.HeatingPeriodAsDP) {
        const [startState, endState] = await Promise.all([
            adapter.getStateAsync("FixHeatingPeriodStart"),
            adapter.getStateAsync("FixHeatingPeriodEnd"),
        ]);

        if (!startState) {
            throw new Error("FixHeatingPeriodStart datapoint is missing");
        }
        if (!endState) {
            throw new Error("FixHeatingPeriodEnd datapoint is missing");
        }

        startRaw = startState.val;
        endRaw = endState.val;
    }

    return {
        start: parseDayMonth(startRaw, "FixHeatingPeriodStart"),
        end: parseDayMonth(endRaw, "FixHeatingPeriodEnd"),
    };
}

function isInHeatingPeriod(start, end, now = new Date()) {
    const currentMonthDay = (now.getMonth() + 1) * 100 + now.getDate();
    const startMonthDay = parseInt(start[1], 10) * 100 + parseInt(start[0], 10);
    const endMonthDay = parseInt(end[1], 10) * 100 + parseInt(end[0], 10);

    if (startMonthDay <= endMonthDay) {
        return currentMonthDay >= startMonthDay && currentMonthDay <= endMonthDay;
    }

    return currentMonthDay >= startMonthDay || currentMonthDay <= endMonthDay;
}

async function refreshHeatingPeriod(adapter, updateCronJobs) {
    const heatingPeriod = await getHeatingPeriodDates(adapter);
    if (updateCronJobs) {
        await updateCronJobs(heatingPeriod);
    }

    const isActive = isInHeatingPeriod(heatingPeriod.start, heatingPeriod.end);
    await adapter.setStateAsync("HeatingPeriodActive", { ack: false, val: isActive });
    if (adapter.config.UseFixHeatingPeriod) {
        await adapter.setStateAsync("info.FixHeatingPeriodStart", { ack: true, val: heatingPeriod.start.join(".") });
        await adapter.setStateAsync("info.FixHeatingPeriodEnd", { ack: true, val: heatingPeriod.end.join(".") });
    }
    return { ...heatingPeriod, isActive };
}

module.exports = {
    getHeatingPeriodDates,
    isInHeatingPeriod,
    parseDayMonth,
    refreshHeatingPeriod,
};
