(() => {
  const serverUrl = "/api/time";
  const syncIntervalMs = 5 * 60 * 1000;
  const clock = document.getElementById("clock");
  const date = document.getElementById("date");
  const stats = document.getElementById("stats");
  const bar = document.getElementById("progress-bar");
  const fill = document.getElementById("progress-fill");

  // calculate the offset of API server time compared with local time, in milliseconds
  // compensates for network latency, assume equal round trip time in each direction
  // +ve offset means local clock is running behind server clock
  const getServerTimeOffset = async () => {
    const clientTimeStart = Date.now();
    const monotonicStart = performance.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(serverUrl, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Time request failed with HTTP ${response.status}`);
      }

      //
      // expect a UTC response from the local API
      //
      // { milliseconds: 1759640048519, datetime: "2025-10-05T04:54:08.519Z" }
      //

      const json = await response.json();

      // performance.now() is monotonic, so a system-clock adjustment during the
      // request cannot produce a negative or otherwise corrupt round-trip time.
      const roundTripTime = performance.now() - monotonicStart;

      // A wall-clock jump invalidates an offset measured against the old clock.
      if (Math.abs(Date.now() - clientTimeStart - roundTripTime) > 100) {
        throw new Error("System time changed during the time request");
      }

      // Parse the server's datetime string into a Date object
      const serverTime = new Date(
        typeof json?.datetime === "string" ? json.datetime : NaN
      );
      const serverUtc = serverTime.getTime();

      if (!Number.isFinite(serverUtc)) {
        throw new Error("Time response did not include a valid datetime");
      }

      const timeOffset = serverUtc - (clientTimeStart + roundTripTime / 2);
      return { offset: timeOffset, roundTripTime };
    } finally {
      // Cover body consumption as well as receipt of the response headers.
      clearTimeout(timeout);
    }
  };

  // Take several samples, discard the slowest requests, and use the median of
  // the fastest three. This reduces bias from transient network queueing.
  const getServerTimeOffsetEstimate = async () => {
    const samples = [];
    const numberOfRequests = 5;
    const delayPerRequest = 100;

    for (let i = 0; i < numberOfRequests; i++) {
      try {
        const sample = await getServerTimeOffset();
        if (
          Number.isFinite(sample.offset) &&
          Number.isFinite(sample.roundTripTime)
        ) {
          samples.push(sample);
        }
      } catch (error) {
        console.warn("Time sync sample failed:", error);
      }

      // Briefly separate requests so one short network stall affects fewer samples.
      if (i < numberOfRequests - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayPerRequest));
      }
    }

    if (samples.length < 3) {
      throw new Error("Could not collect enough valid time samples");
    }

    const fastestSamples = samples
      .sort((a, b) => a.roundTripTime - b.roundTripTime)
      .slice(0, 3);
    const offsets = fastestSamples
      .map((sample) => sample.offset)
      .sort((a, b) => a - b);

    return {
      offset: offsets[Math.floor(offsets.length / 2)],
      range: offsets[offsets.length - 1] - offsets[0],
      roundTripTime: fastestSamples[0].roundTripTime,
    };
  };

  // format the time as a string
  const formatTime = (time) => {
    const hours = time.getHours().toString().padStart(2, "0");
    const minutes = time.getMinutes().toString().padStart(2, "0");
    const seconds = time.getSeconds().toString().padStart(2, "0");
    return `${hours}:${minutes}:${seconds}`;
  };

  // format the date
  const formatDate = (date) => {
    const day = date.getDate();
    const year = date.getFullYear();

    // format e.g Friday, 1 January 2021
    return `${date.toLocaleDateString("en-GB", {
      weekday: "long",
    })}, ${day} ${date.toLocaleDateString("en-GB", {
      month: "long",
    })} ${year}`;
  };

  // function to return a string saying how behind or ahead the clock, use descriptive text for the time offset
  // e.g "slightly behind"
  // under 0.100 seconds, "close to server time"
  // 0.1 to 0.5 seconds, "slightly ahead/behind"
  // over 0.5 seconds, "ahead/behind"
  const getTimeOffsetDescription = (offset) => {
    const error = Math.abs(offset) / 1000;
    if (error <= 0.1) return "close to server time";
    return `${error < 0.5 ? "slightly " : ""}${offset <= 0 ? "ahead" : "behind"}`;
  };

  const resizeFont = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const newFontSize = Math.min(width * 0.2, height * 0.5);

    // set font size of clock
    clock.style.fontSize = `${newFontSize}px`;

    // set font size of date to be 15% of clock font size
    date.style.fontSize = `${newFontSize * 0.15}px`;
  };

  const analogClockEl = document.getElementById("analog-clock");

  const syncAnalogClockToOffset = (offsetMs) => {
    if (!analogClockEl || typeof analogClockEl.setEpochMs !== "function")
      return;
    const correctedEpoch = Date.now() + offsetMs;
    analogClockEl.setEpochMs(correctedEpoch);
    if (typeof analogClockEl.resume === "function") {
      analogClockEl.resume();
    }
  };

  const setStatsText = (message) => {
    const p = document.createElement("p");
    p.textContent = message;
    stats.replaceChildren(p);
  };

  // update clock in DOM
  const updateClock = (time, opts) => {
    const { highlight, dim } = opts;

    // update the time in the DOM
    clock.textContent = formatTime(time);

    // update the date in the DOM
    date.textContent = formatDate(time);

    // highlight the text if the seconds are a multiple of 5
    if (highlight) {
      clock.classList.add("highlight");
    } else {
      clock.classList.remove("highlight");
    }

    // dim clock and date text when not synchronised
    if (dim) {
      clock.classList.add("dim");
      date.classList.add("dim");
    } else {
      clock.classList.remove("dim");
      date.classList.remove("dim");
    }
  };

  // update the progress bar
  let previousBarPhase = null;
  const updateBar = (time) => {
    const seconds = time.getSeconds();
    const milliseconds = time.getMilliseconds();
    const totalSeconds = seconds + milliseconds / 1000;
    const phase = Math.floor(totalSeconds / 5) % 2;
    const progressInPhase = totalSeconds % 5;
    if (phase !== previousBarPhase) {
      bar.classList.toggle("alternate", phase === 1);
      previousBarPhase = phase;
    }

    fill.style.transform = `scaleX(${progressInPhase / 5})`;
  };

  const main = async () => {
    try {
      let serverTimeOffset = 0;
      let lastSyncAt = null;
      let syncState = "local";
      let syncPromise = null;
      let clockTimeout;

      // set font size on page load
      resizeFont();

      // set font size on resizing of window
      window.addEventListener("resize", resizeFont);

      // Start analog clock with local time immediately
      syncAnalogClockToOffset(0);
      setStatsText("Estimating server time; showing local time until synchronised...");

      const renderClock = () => {
        clearTimeout(clockTimeout);
        if (
          syncState === "synchronised" &&
          performance.now() - lastSyncAt > syncIntervalMs + 30_000
        ) {
          syncState = "stale";
          setStatsText("Time estimate is stale; waiting for server synchronisation.");
        }

        // Calculate at render time so delayed callbacks cannot display old seconds.
        const now = new Date(Date.now() + serverTimeOffset);
        updateClock(now, {
          highlight: now.getSeconds() % 5 === 0,
          dim: syncState !== "synchronised",
        });
        clockTimeout = setTimeout(renderClock, 1000 - now.getMilliseconds());
      };
      renderClock();

      // update the progress bar using requestAnimationFrame for very smooth animation
      const updateBarLoop = () => {
        const now = Date.now();
        const syncedNow = new Date(now + serverTimeOffset);
        updateBar(syncedNow);
        requestAnimationFrame(updateBarLoop);
      };
      updateBarLoop();

      const synchronizeWithServer = () => {
        // Reuse an in-flight synchronisation so interval and visibility events
        // cannot start overlapping groups of network requests.
        if (syncPromise) return syncPromise;

        syncPromise = getServerTimeOffsetEstimate()
          .then(({ offset, range, roundTripTime }) => {
            serverTimeOffset = offset;
            lastSyncAt = performance.now();
            syncState = "synchronised";
            syncAnalogClockToOffset(serverTimeOffset);
            renderClock();

            // +ve serverTimeOffset means the local clock is behind server time.
            const p = document.createElement("p");
            p.title = "Offset is the estimated local clock difference. RTT is the fastest round-trip time. Sample spread is not an accuracy bound.";
            const strong = document.createElement("strong");
            strong.textContent = getTimeOffsetDescription(serverTimeOffset);
            p.append(
              "Your clock is ",
              strong,
              `. Offset: ${(-serverTimeOffset / 1000).toFixed(3)} s · ` +
                `spread: ${range.toFixed(0)} ms · ` +
                `RTT: ${roundTripTime.toFixed(0)} ms.`
            );
            stats.replaceChildren(p);
          })
          .catch((error) => {
            console.warn("Time synchronisation failed:", error);
            syncState = lastSyncAt === null ? "local" : "stale";
            const message = error instanceof Error ? error.message : String(error);
            setStatsText(
              `Could not sync with server time: ${message}. ` +
                (lastSyncAt === null
                  ? "Showing local time."
                  : "Showing the last server estimate; it may be inaccurate.")
            );
            renderClock();
          })
          .finally(() => {
            syncPromise = null;
          });

        return syncPromise;
      };

      // Retry periodically so oscillator drift, sleep/resume, and manual system
      // clock adjustments do not permanently invalidate the initial offset.
      setInterval(synchronizeWithServer, syncIntervalMs);

      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
          renderClock();
          synchronizeWithServer();
        }
      });

      await synchronizeWithServer();
    } catch (error) {
      console.error(error);

      // display error to user
      const message = error instanceof Error ? error.message : String(error);
      setStatsText(`Could not sync with server time: ${message}`);
      if (analogClockEl) {
        if (typeof analogClockEl.syncToSystemTime === "function") {
          analogClockEl.syncToSystemTime();
        } else if (typeof analogClockEl.resume === "function") {
          analogClockEl.resume();
        }
      }
    }
  }; // main

  main();
})();
