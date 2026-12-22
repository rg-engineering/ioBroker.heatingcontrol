const path = require("path");
const { expect } = require("chai");
const { tests } = require("@iobroker/testing");
const { CheckOverride } = require("../lib/database.js");
const { CreateDatapoints } = require("../lib/datapoints.js");

function createOverrideAdapter({ temperature, duration, overrideMode = 1, extendOverride = false }) {
    const states = {
        "Rooms.Living.TemperaturOverride": { val: temperature },
        "Rooms.Living.TemperaturOverrideTime": { val: duration },
    };
    const writes = [];
    return {
        config: { OverrideMode: overrideMode, ExtendOverride: extendOverride, UseVisFromPittini: false },
        writes,
        log: { debug: () => undefined, error: () => undefined, warn: () => undefined },
        getStateAsync: async (id) => states[id] || null,
        setState: (id, state) => writes.push({ id, state }),
        setStateAsync: async (id, state) => writes.push({ id, state }),
    };
}

function createDatapointAdapter() {
    const objects = new Map([
        ["Rooms.Living.TemperaturOverrideTime", {
            type: "state",
            common: {
                name: "TemperaturOverrideTime",
                role: "level.timer",
                type: "string",
                unit: "hh:mm",
                read: true,
                write: true,
                states: { "01:00": "legacy option" },
            },
            native: { id: "Rooms.Living.TemperaturOverrideTime" },
        }],
    ]);
    const errors = [];
    return {
        config: {
            rooms: [{ name: "Living", isActive: true }],
            NumberOfProfiles: 1,
            NumberOfPeriods: 1,
            ProfileType: 1,
            TemperatureDecrease: 0,
            UseVisFromPittini: true,
            UseValveProtection: false,
            UseActors: false,
            UseFireplaceMode: false,
            HeatingPeriodAsDP: false,
            UseFixHeatingPeriod: false,
            UseMinTempPerRoom: false,
            UseChangesFromThermostat: 0,
            UseAddTempSensors: false,
            regulatorType: 0,
        },
        objects,
        errors,
        log: {
            debug: () => undefined,
            info: () => undefined,
            warn: () => undefined,
            error: (message) => errors.push(message),
        },
        setObjectNotExistsAsync: async (id, object) => {
            if (!objects.has(id)) objects.set(id, object);
        },
        getObjectAsync: async (id) => objects.get(id) || null,
        extendObject: async (id, patch) => {
            const current = objects.get(id);
            objects.set(id, { ...current, common: { ...current.common, ...patch.common } });
        },
        getAdapterObjectsAsync: async () => Object.fromEntries(objects),
    };
}

const overrideDurations = {
    "00:05": "5 min",
    "00:10": "10 min",
    "00:15": "15 min",
    "00:30": "30 min",
    "00:45": "45 min",
    "01:00": "1 h",
    "01:30": "1 h 30 min",
    "02:00": "2 h",
};

tests.unit(path.join(__dirname, ".."), {
    defineAdditionalTests() {
        describe("CheckOverride", () => {
            let originalTimers;
            let activeTimers;
            let nextTimerId;

            beforeEach(() => {
                originalTimers = {
                    setTimeout: global.setTimeout,
                    clearTimeout: global.clearTimeout,
                    setInterval: global.setInterval,
                    clearInterval: global.clearInterval,
                };
                activeTimers = new Map();
                nextTimerId = 0;
                const schedule = (type, callback, delay, args) => {
                    const id = ++nextTimerId;
                    activeTimers.set(id, { type, callback, delay, args });
                    return id;
                };
                global.setTimeout = (callback, delay, ...args) => schedule("timeout", callback, delay, args);
                global.clearTimeout = (id) => activeTimers.delete(id);
                global.setInterval = (callback, delay, ...args) => schedule("interval", callback, delay, args);
                global.clearInterval = (id) => activeTimers.delete(id);
            });

            afterEach(() => {
                global.setTimeout = originalTimers.setTimeout;
                global.clearTimeout = originalTimers.clearTimeout;
                global.setInterval = originalTimers.setInterval;
                global.clearInterval = originalTimers.clearInterval;
            });

            function activeRoom() {
                return {
                    Name: "Living",
                    State: "override",
                    IsInOverride: true,
                    TemperaturOverride: 20,
                    overrideTime: "001:000",
                    OverrideTimerId: null,
                    RemainingOverrideTimerId: null,
                    RemainingOverrideTime: 0,
                };
            }

            function addActiveTimers(room) {
                room.OverrideTimerId = setTimeout(() => undefined, 60 * 60 * 1000);
                room.RemainingOverrideTimerId = setInterval(() => undefined, 60 * 1000);
                room.RemainingOverrideTime = 60;
            }

            it("updates a changed temperature without extending the timer when configured", async () => {
                const adapter = createOverrideAdapter({ temperature: 22, duration: "01:00" });
                const room = activeRoom();
                addActiveTimers(room);
                const oldTimeout = room.OverrideTimerId;
                const oldInterval = room.RemainingOverrideTimerId;

                await CheckOverride(room, adapter);

                expect(room.TemperaturOverride).to.equal(22);
                expect(room.OverrideTimerId).to.equal(oldTimeout);
                expect(room.RemainingOverrideTimerId).to.equal(oldInterval);
                expect(room.RemainingOverrideTime).to.equal(60);
                expect(activeTimers.size).to.equal(2);
            });

            it("restarts the timeout and countdown when the duration changes", async () => {
                const adapter = createOverrideAdapter({ temperature: 20, duration: "00:30" });
                const room = activeRoom();
                addActiveTimers(room);
                const oldTimeout = room.OverrideTimerId;
                const oldInterval = room.RemainingOverrideTimerId;

                await CheckOverride(room, adapter);

                expect(room.overrideTime).to.equal("000:030");
                expect(room.OverrideTimerId).not.to.equal(oldTimeout);
                expect(room.RemainingOverrideTimerId).not.to.equal(oldInterval);
                expect(activeTimers.get(room.OverrideTimerId)).to.include({ type: "timeout", delay: 30 * 60 * 1000 });
                expect(room.RemainingOverrideTime).to.equal(30);
                expect(adapter.writes).to.deep.include({
                    id: "Rooms.Living.TemperaturOverrideRemainingTime",
                    state: { val: 30, ack: true },
                });
                expect(activeTimers.size).to.equal(2);
            });

            it("restarts the timeout and countdown when ExtendOverride is enabled and temperature changes", async () => {
                const adapter = createOverrideAdapter({ temperature: 22, duration: "01:00", extendOverride: true });
                const room = activeRoom();
                addActiveTimers(room);
                const oldTimeout = room.OverrideTimerId;
                const oldInterval = room.RemainingOverrideTimerId;

                await CheckOverride(room, adapter);

                expect(room.TemperaturOverride).to.equal(22);
                expect(room.OverrideTimerId).not.to.equal(oldTimeout);
                expect(room.RemainingOverrideTimerId).not.to.equal(oldInterval);
                expect(activeTimers.get(room.OverrideTimerId).delay).to.equal(60 * 60 * 1000);
                expect(room.RemainingOverrideTime).to.equal(60);
                expect(activeTimers.size).to.equal(2);
            });

            it("uses the profile-point timeout and clears the countdown outside timed mode", async () => {
                const adapter = createOverrideAdapter({ temperature: 20, duration: "00:30", overrideMode: 0 });
                const room = activeRoom();
                addActiveTimers(room);

                await CheckOverride(room, adapter);

                expect(activeTimers.get(room.OverrideTimerId)).to.include({ type: "timeout", delay: 24 * 60 * 60 * 1000 });
                expect(room.RemainingOverrideTimerId).to.equal(null);
                expect(room.RemainingOverrideTime).to.equal(0);
                expect(adapter.writes).to.deep.include({
                    id: "Rooms.Living.TemperaturOverrideRemainingTime",
                    state: { val: 0, ack: true },
                });
                expect(activeTimers.size).to.equal(1);
            });

            it("clears both timers when an override stops", async () => {
                const adapter = createOverrideAdapter({ temperature: 0, duration: "00:30" });
                const room = activeRoom();
                addActiveTimers(room);

                await CheckOverride(room, adapter);

                expect(room.OverrideTimerId).to.equal(null);
                expect(room.RemainingOverrideTimerId).to.equal(null);
                expect(room.RemainingOverrideTime).to.equal(0);
                expect(room.State).to.equal("auto");
                expect(activeTimers.size).to.equal(0);
                expect(adapter.writes).to.deep.include({
                    id: "Rooms.Living.TemperaturOverrideRemainingTime",
                    state: { val: 0, ack: true },
                });
            });
        });

        describe("Override duration datapoints", () => {
            it("creates preset choices and updates an existing room state", async () => {
                const adapter = createDatapointAdapter();

                await CreateDatapoints(adapter, "en");

                const roomState = adapter.objects.get("Rooms.Living.TemperaturOverrideTime").common;
                const visState = adapter.objects.get("vis.RoomValues.TemperaturOverrideTime").common;
                expect(adapter.errors).to.deep.equal([]);
                expect(roomState).to.include({ role: "value.select", type: "string", unit: "" });
                expect(roomState.states).to.deep.equal(overrideDurations);
                expect(visState).to.include({ role: "value.select", type: "string", unit: "" });
                expect(visState.states).to.deep.equal(overrideDurations);
            });
        });
    },
});
