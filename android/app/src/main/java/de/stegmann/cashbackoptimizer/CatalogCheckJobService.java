package de.stegmann.cashbackoptimizer;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;

public final class CatalogCheckJobService extends JobService {
    public static final int JOB_ID = 4201;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile Future<?> runningTask;
    private volatile AtomicBoolean currentStopped;

    public static void syncSchedule(Context context) {
        Context app = context.getApplicationContext();
        JobScheduler scheduler = (JobScheduler) app.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (scheduler == null) return;

        WatchStore.WatchState state = WatchStore.getState(app);
        if (!state.alertsEnabled || state.watchlist.isEmpty()) {
            scheduler.cancel(JOB_ID);
            return;
        }

        long intervalMs = Math.max(1, state.intervalHours) * 60L * 60L * 1000L;
        JobInfo existing = scheduler.getPendingJob(JOB_ID);
        if (existing != null && existing.getIntervalMillis() == intervalMs) {
            return;
        }

        long flexMs = Math.min(intervalMs / 4L, 30L * 60L * 1000L);
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(app, CatalogCheckJobService.class))
            .setPeriodic(intervalMs, flexMs)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build();
        try {
            scheduler.schedule(job);
        } catch (SecurityException ignored) {
            // Defensive guard if OS policy restricts background network constraints.
        }
    }

    public static WatchStore.CheckOutcome runCheckNow(Context context, boolean force, boolean notifyUser) {
        Context app = context.getApplicationContext();
        CatalogRepository.FetchResult result = CatalogRepository.fetchCatalog(app, force, false);
        if (result.status == CatalogRepository.Status.UPDATED) {
            return WatchStore.evaluateHtml(app, result.readHtml(), notifyUser, "Keine Änderung");
        }
        if (result.status == CatalogRepository.Status.NOT_MODIFIED) {
            if (WatchStore.hasUnseededWatch(app)) {
                return WatchStore.evaluateHtml(app, result.readHtml(), false, "Basisstände erfasst");
            }
            WatchStore.recordCheckStatus(app, "Keine Änderung (304)", true);
            return new WatchStore.CheckOutcome(
                WatchStore.getState(app).watchlist.size(),
                0,
                java.util.Collections.emptyList(),
                "Keine Änderung (304)"
            );
        }
        if (result.status == CatalogRepository.Status.OFFLINE_CACHE) {
            WatchStore.recordCheckStatus(app, "Offline (Cache aktiv)", true);
        } else {
            WatchStore.recordCheckStatus(app, "Abruf fehlgeschlagen", true);
        }
        return new WatchStore.CheckOutcome(
            WatchStore.getState(app).watchlist.size(),
            0,
            java.util.Collections.emptyList(),
            "Offline / Fehler"
        );
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        final AtomicBoolean stopped = new AtomicBoolean(false);
        currentStopped = stopped;
        runningTask = executor.submit(() -> {
            try {
                if (!stopped.get()) {
                    runCheckNow(CatalogCheckJobService.this, false, true);
                }
            } finally {
                if (!stopped.get()) {
                    jobFinished(params, false);
                }
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        AtomicBoolean stopped = currentStopped;
        if (stopped != null) {
            stopped.set(true);
        }
        Future<?> task = runningTask;
        if (task != null) {
            task.cancel(true);
        }
        return true;
    }

    @Override
    public void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }
}
