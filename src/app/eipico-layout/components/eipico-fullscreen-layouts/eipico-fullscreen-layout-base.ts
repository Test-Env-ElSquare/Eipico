import {
  ChangeDetectorRef,
  Directive,
  NgZone,
  OnDestroy,
  OnInit,
} from '@angular/core';
import { Router } from '@angular/router';
import { ActivatedLineSku, DominantMachine, LayoutService } from '../../layout.service';
import { EMPTY, Subscription, timer } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { LayoutLine, LayoutSection } from './eipico-layout-data';

interface LineStats {
  machineCount: number;
  lastUpdate: string;
  lastUpdateTimestamp: number | null;
  cssClass: string;
  isRunning: boolean;
  machines: any[];
}

interface ScaleStatus {
  scaleName: string;
  room: string;
  lastSignalTime: string | null;
}

interface DispensingRoom {
  name: string;
  scales: ScaleStatus[];
}

@Directive()
export abstract class EipicoFullscreenLayoutBase implements OnInit, OnDestroy {
  abstract factoryId: number;
  abstract title: string;
  abstract pageLabel: string;
  abstract exitLink: string;
  abstract productionSections: LayoutSection[];
  customProductionSectionGroups: LayoutSection[][] | null = null;
  dispensingRoomStartIndex = 0;
  dispensingRoomEndIndex = Number.MAX_SAFE_INTEGER;

  showDialog = false;
  showHistoryDialog = false;
  historyLoading = false;
  historyError = false;
  quickHistory: any = null;
  quickHistoryEnergy: any = null;
  historyEnergyLoading = false;
  quickHistoryLineId: number | null = null;
  quickHistoryTitle = '';
  dialogTitle = '';
  machines: any[] = [];
  currentOpenedLineId: string | null = null;
  receivedData: any[] = [];
  lineStats: Record<number, LineStats> = {};
  lineStatusEffects: Record<number, string> = {};
  currentBatches: Record<number, ActivatedLineSku> = {};
  dominantMachines = new Set<string>();
  machineStatusEffects: Record<string, string> = {};
  scaleStatusText = 'Connecting scales...';
  dispensingRooms: DispensingRoom[] = [];
  productionSectionGroups: LayoutSection[][] = [[], []];
  private scalesByRoomAndName: Record<string, ScaleStatus> = {};
  private lineStatusEffectTimers: Record<number, any> = {};
  private machineStatusEffectTimers: Record<string, any> = {};
  private staleLinesRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private activatedSkusSubscription: Subscription | null = null;
  private dominantMachinesSubscription: Subscription | null = null;
  private historicalSummarySubscription: Subscription | null = null;
  private historicalEnergySubscription: Subscription | null = null;
  private readonly lineStaleThresholdMs = 15 * 60 * 1000;
  private readonly staleThresholdMs = 3 * 60 * 60 * 1000;
  protected constructor(
    protected layoutService: LayoutService,
    protected router: Router,
    protected cdr: ChangeDetectorRef,
    protected ngZone: NgZone,
  ) {}

  // ── Timeline debug: every step logged with ms since the page opened ──
  private timelineStartMs = 0;
  private timelineConnectedMs: number | null = null;
  private timelineLastSignalMs: number | null = null;
  private timelineSignalCount = 0;

  private logTimeline(step: string, extra: Record<string, unknown> = {}): void {
    const now = performance.now();
    console.log(
      `%c[Timeline][F${this.factoryId}] +${Math.round(now - this.timelineStartMs)}ms  ${step}`,
      'color:#0a7;font-weight:bold',
      { at: new Date().toLocaleTimeString(), ...extra },
    );
  }

  private logMachineSignalTimeline(data: any[]): void {
    const now = performance.now();
    this.timelineSignalCount++;
    const lines = Array.isArray(data) ? data : [];
    const machineCount = lines.reduce(
      (sum, line) => sum + (line?.machines?.length ?? 0),
      0,
    );
    const latestMachineTs = lines
      .flatMap((line) => line?.machines ?? [])
      .map((m: any) => this.getLatestMachineTimestamp([m]))
      .filter((ts): ts is number => ts !== null)
      .reduce((max, ts) => Math.max(max, ts), 0);

    this.logTimeline(
      this.timelineSignalCount === 1
        ? '⭐ FIRST ReceiveFactorySignals'
        : `ReceiveFactorySignals #${this.timelineSignalCount}`,
      {
        msSinceConnected:
          this.timelineConnectedMs !== null
            ? Math.round(now - this.timelineConnectedMs)
            : null,
        msSincePreviousSignal:
          this.timelineLastSignalMs !== null
            ? Math.round(now - this.timelineLastSignalMs)
            : null,
        lineCount: lines.length,
        machineCount,
        lineIds: lines.map((l) => l?.lineId),
        newestMachineSignal: latestMachineTs
          ? new Date(latestMachineTs).toLocaleTimeString()
          : null,
        rawFirstLine: lines[0],
      },
    );
    this.timelineLastSignalMs = now;
  }

  ngOnInit(): void {
    this.timelineStartMs = performance.now();
    this.logTimeline('Page init', { page: this.pageLabel, url: location.href });
    this.productionSectionGroups = this.buildProductionSectionGroups();
    this.staleLinesRefreshTimer = setInterval(() => {
      this.cdr.detectChanges();
    }, 60 * 1000);
    this.startActivatedSkusPolling();
    this.startDominantMachinesPolling();
    this.onStartConnection();
  }

  ngOnDestroy(): void {
    Object.values(this.lineStatusEffectTimers).forEach((timer) =>
      clearTimeout(timer),
    );
    Object.values(this.machineStatusEffectTimers).forEach((timer) =>
      clearTimeout(timer),
    );
    if (this.staleLinesRefreshTimer) {
      clearInterval(this.staleLinesRefreshTimer);
    }
    this.activatedSkusSubscription?.unsubscribe();
    this.activatedSkusSubscription = null;
    this.dominantMachinesSubscription?.unsubscribe();
    this.dominantMachinesSubscription = null;
    this.historicalSummarySubscription?.unsubscribe();
    this.historicalSummarySubscription = null;
    this.historicalEnergySubscription?.unsubscribe();
    this.historicalEnergySubscription = null;
    this.layoutService.stopConnection();
    this.layoutService.stopScaleStatusConnection();
  }

  private startDominantMachinesPolling(): void {
    this.dominantMachinesSubscription = timer(0, 60 * 1000)
      .pipe(
        switchMap(() =>
          this.layoutService.getDominantMachines().pipe(
            catchError((error) => {
              console.error('[Dominant Machines] Failed to load dominant machines', error);
              return EMPTY;
            }),
          ),
        ),
      )
      .subscribe((machines: DominantMachine[]) => {
        this.ngZone.run(() => {
          this.dominantMachines = new Set(
            machines
              .filter((machine) => machine.isDominant)
              .map((machine) => this.getDominantMachineKey(machine.lineId, machine.machineName)),
          );
          this.cdr.detectChanges();
        });
      });
  }

  isDominantMachine(lineId: number, machine: any): boolean {
    return this.dominantMachines.has(
      this.getDominantMachineKey(lineId, machine?.machineName),
    );
  }

  private getDominantMachineKey(lineId: number, machineName: string): string {
    return lineId + '|' + (machineName || '').trim().toLowerCase();
  }
  private startActivatedSkusPolling(): void {
    this.activatedSkusSubscription = timer(0, 60 * 1000)
      .pipe(
        switchMap(() =>
          this.layoutService.getAllLinesActivatedSkus(this.factoryId).pipe(
            catchError((error) => {
              console.error(
                `[Current Batch][Factory ${this.factoryId}] Failed to load activated SKUs`,
                error,
              );
              return EMPTY;
            }),
          ),
        ),
      )
      .subscribe((skus) => {
        this.ngZone.run(() => {
          this.currentBatches = skus.reduce(
            (result, sku) => {
              result[sku.lineId] = sku;
              return result;
            },
            {} as Record<number, ActivatedLineSku>,
          );
          this.cdr.detectChanges();
        });
      });
  }

  getCurrentBatch(lineId: number): ActivatedLineSku | null {
    return this.currentBatches[lineId] ?? null;
  }
  openQuickHistory(event: Event, lineId: number): void {
    event.preventDefault();
    event.stopPropagation();
    this.historicalSummarySubscription?.unsubscribe();
    this.historicalEnergySubscription?.unsubscribe();
    this.quickHistoryLineId = lineId;
    this.quickHistoryTitle = `${this.getLineName(lineId)} - Quick History`;
    this.quickHistory = null;
    this.quickHistoryEnergy = null;
    this.historyEnergyLoading = true;
    this.historyError = false;
    this.historyLoading = true;
    this.showDialog = false;
    this.showHistoryDialog = true;

    this.historicalSummarySubscription = this.layoutService
      .getLineHistoricalSummary(this.factoryId, lineId)
      .subscribe({
        next: (data) => {
          this.quickHistory = data?.[0]?.filerreads ?? null;
          this.historyLoading = false;
          this.historyError = !this.quickHistory;
          this.cdr.detectChanges();
        },
        error: (error) => {
          console.error(`[Quick History][Line ${lineId}] Failed to load`, error);
          this.quickHistory = null;
          this.historyLoading = false;
          this.historyError = true;
          this.cdr.detectChanges();
        },
      });

    this.historicalEnergySubscription = this.layoutService
      .getLineEnergySummary(lineId)
      .subscribe({
        next: (data) => {
          this.quickHistoryEnergy = data;
          this.historyEnergyLoading = false;
          this.cdr.detectChanges();
        },
        error: (error) => {
          console.error(`[Quick History Energy][Line ${lineId}] Failed to load`, error);
          this.quickHistoryEnergy = null;
          this.historyEnergyLoading = false;
          this.cdr.detectChanges();
        },
      });
  }

  closeQuickHistory(): void {
    this.showHistoryDialog = false;
    this.historicalSummarySubscription?.unsubscribe();
    this.historicalSummarySubscription = null;
    this.historicalEnergySubscription?.unsubscribe();
    this.historicalEnergySubscription = null;
  }

  openFullHistory(): void {
    if (this.quickHistoryLineId === null) {
      return;
    }

    this.router.navigate(['/Historical'], {
      queryParams: {
        factoryId: this.factoryId,
        lineId: this.quickHistoryLineId,
      },
    });
  }

  getQuickHistoryPercent(key: string): string {
    const value = Number(this.quickHistory?.[key] ?? 0) * 100;
    return `${value.toFixed(1)}%`;
  }
  onStartConnection(): void {
    this.logTimeline('Machines hub: start() called', {
      hubUrl: `signalsHub?factoryId=${this.factoryId}`,
    });
    this.layoutService
      .startConnection(this.factoryId, (data: any[]) => {
        const receivedAt = performance.now();
        this.logMachineSignalTimeline(data);
        this.logSignalReceived(data, receivedAt);
        this.ngZone.run(() => {
          this.receivedData = data;
          this.updateMachinesData(data);
          this.cdr.detectChanges();
          this.logRenderDebug(data, receivedAt);
          requestAnimationFrame(() =>
            this.logTimeline('Machines rendered on screen', {
              renderMs: Math.round(performance.now() - receivedAt),
            }),
          );
        });
      })
      .then(() => {
        this.timelineConnectedMs = performance.now();
        const hub = this.layoutService.hubConnection;
        this.logTimeline('Machines hub: CONNECTED (waiting for first signal...)', {
          connectionId: hub.connectionId,
          state: hub.state,
        });
        hub.onreconnecting((err) =>
          this.logTimeline('Machines hub: RECONNECTING', { error: err?.message }),
        );
        hub.onreconnected((id) => {
          this.timelineConnectedMs = performance.now();
          this.timelineSignalCount = 0;
          this.logTimeline('Machines hub: RECONNECTED (waiting for snapshot...)', {
            connectionId: id,
          });
        });
        hub.onclose((err) =>
          this.logTimeline('Machines hub: CLOSED', { error: err?.message }),
        );
        this.onStartScaleStatusConnection();
      })
      .catch((err) => {
        this.logTimeline('Machines hub: FAILED to connect', { error: err?.message });
        console.error('SignalR error:', err);
      });
  }

  onStartScaleStatusConnection(): void {
    this.logTimeline('Scales hub: start() called');
    this.layoutService
      .startScaleStatusConnection(this.factoryId)
      .then(() => {
        this.logTimeline('Scales hub: CONNECTED');
        this.layoutService.onInitialScales((data: any[]) => {
          this.logTimeline('⭐ InitialScales received', {
            scaleCount: Array.isArray(data) ? data.length : 0,
          });
          this.ngZone.run(() => {
            this.setScales(data);
            this.cdr.detectChanges();
          });
        });

        this.layoutService.onScaleUpdate((updated: any) => {
          this.logTimeline('ReceiveScaleUpdate', {
            scaleName: updated?.scaleName,
            lastSignalTime: updated?.lastSignalTime,
          });
          this.ngZone.run(() => {
            this.upsertScale(updated);
            this.cdr.detectChanges();
          });
        });
      })
      .catch((err) => {
        this.scaleStatusText = 'Scale connection failed';
        console.error('Scale status SignalR error:', err);
      });
  }

  setScales(scales: any[]): void {
    this.scalesByRoomAndName = {};
    scales.forEach((scale) => this.upsertScale(scale, false));
    this.rebuildDispensingRooms();
  }

  upsertScale(scale: any, rebuild = true): void {
    if (!scale?.scaleName) {
      return;
    }

    const normalizedScale: ScaleStatus = {
      scaleName: scale.scaleName,
      room: scale.room || 'Unassigned Room',
      lastSignalTime: scale.lastSignalTime || null,
    };

    this.scalesByRoomAndName[this.getScaleKey(normalizedScale)] =
      normalizedScale;

    if (rebuild) {
      this.rebuildDispensingRooms();
    }
  }

  updateMachinesData(lines: any[]): void {
    this.receivedData = lines;

    if (this.showDialog && this.currentOpenedLineId) {
      this.goToMachineDetails(this.currentOpenedLineId);
    }

    lines.forEach((line: any) => {
      const machines: any[] = line.machines || [];
      const speeds: number[] = machines.map(
        (m: any) => m.latestSignal?.speed ?? 0,
      );

      let cssClass = 'white';
      if (machines.length > 0) {
        cssClass = speeds.some((speed: number) => speed > 0) ? 'green' : 'pink';
      }

      const lastUpdateTimestamp = this.getLatestMachineTimestamp(machines);
      const previousStats = this.lineStats[line.lineId];
      const isRunning = cssClass === 'green';
      this.trackMachineStatusEffects(line.lineId, machines, previousStats);

      this.lineStats[line.lineId] = {
        machineCount: line.machineCount ?? 0,
        lastUpdate: lastUpdateTimestamp
          ? this.formatDateTime(new Date(lastUpdateTimestamp))
          : '',
        lastUpdateTimestamp,
        cssClass,
        isRunning,
        machines: this.sortMachines(machines),
      };

      if (
        previousStats &&
        previousStats.cssClass !== 'white' &&
        cssClass !== 'white' &&
        previousStats.isRunning !== isRunning
      ) {
        this.showLineStatusEffect(line.lineId, isRunning);
      }
    });
  }

  goToMachineDetails(lineId: string | null): void {
    if (!lineId) {
      this.machines = [];
      this.showDialog = false;
      return;
    }

    this.currentOpenedLineId = lineId;
    this.machines = this.getLineMachines(+lineId);
    this.dialogTitle = `${this.getSectionName(+lineId)} - ${this.getLineName(
      +lineId,
    )}`;
    this.showDialog = true;
  }

  exitFullscreen(): void {
    this.router.navigate([this.exitLink]);
  }

  getCssClass(lineId: number): string {
    if (this.isLineStale(lineId)) {
      return 'gray';
    }

    return this.lineStats[lineId]?.cssClass ?? 'white';
  }

  getMachineCount(lineId: number): string {
    const count = this.lineStats[lineId]?.machineCount;
    return count !== undefined ? `${count} Machines` : 'No data';
  }

  getLastUpdate(lineId: number): string {
    return this.lineStats[lineId]?.lastUpdate ?? '';
  }

  isLineRunning(lineId: number): boolean {
    return this.lineStats[lineId]?.isRunning ?? false;
  }

  isLineStale(lineId: number): boolean {
    const lastUpdateTimestamp = this.lineStats[lineId]?.lastUpdateTimestamp;

    return (
      lastUpdateTimestamp !== null &&
      lastUpdateTimestamp !== undefined &&
      Date.now() - lastUpdateTimestamp > this.lineStaleThresholdMs
    );
  }

  getLineStatusEffect(lineId: number): string {
    return this.lineStatusEffects[lineId] ?? '';
  }

  getMachineStatusEffect(lineId: number, machine: any): string {
    return (
      this.machineStatusEffects[this.getMachineEffectKey(lineId, machine)] ?? ''
    );
  }

  getLineStatusText(lineId: number): string {
    if (!this.lineStats[lineId]) {
      return 'NO DATA';
    }

    if (this.isLineStale(lineId)) {
      return 'STALE';
    }

    return this.isLineRunning(lineId) ? 'ON' : 'OFF';
  }

  private getLatestMachineTimestamp(machines: any[]): number | null {
    const validTimestamps = machines
      .map((machine) => new Date(machine?.latestTimeStamp).getTime())
      .filter((timestamp) => !Number.isNaN(timestamp));

    return validTimestamps.length ? Math.max(...validTimestamps) : null;
  }

  getLineMachines(lineId: number): any[] {
    return this.lineStats[lineId]?.machines ?? [];
  }

  getMachineStatusClass(machine: any): string {
    if (this.isMachineStale(machine)) {
      return 'stale';
    }

    return (machine.latestSignal?.speed ?? 0) > 0 ? 'running' : 'stopped';
  }

  isMachineStale(machine: any): boolean {
    const timestamp = new Date(machine?.latestTimeStamp).getTime();

    return (
      !Number.isNaN(timestamp) &&
      Date.now() - timestamp > this.lineStaleThresholdMs
    );
  }

  isMachineRunning(machine: any): boolean {
    return this.getMachineStatusClass(machine) === 'running';
  }

  getMachineSpeed(machine: any): string {
    const speed = machine.latestSignal?.speed;
    return speed === undefined || speed === null
      ? '-'
      : Math.round(speed).toString();
  }

  getMachineCountValue(machine: any): string {
    const count =
      machine.latestSignal?.count ??
      machine.latestSignal?.counter ??
      machine.latestSignal?.productionCount ??
      machine.count ??
      machine.counter ??
      machine.productionCount;

    return count === undefined || count === null
      ? '-'
      : Math.round(Number(count)).toString();
  }

 

  getScaleLastSignal(scale: ScaleStatus): string {
    return scale.lastSignalTime
      ? this.formatDateTime(scale.lastSignalTime)
      : '-';
  }
  isScaleStale(scale: ScaleStatus): boolean {
    if (!scale.lastSignalTime) {
      return false; // "no signal" is its own state, not "stale"
    }

    const lastSignal = new Date(scale.lastSignalTime).getTime();
    if (Number.isNaN(lastSignal)) {
      return false;
    }

    return Date.now() - lastSignal > this.staleThresholdMs;
  }

  getScaleStatusLabel(scale: ScaleStatus): string {
    if (!scale.lastSignalTime) {
      return 'No signal';
    }

    return this.isScaleStale(scale) ? 'Stale' : 'Live';
  }
  getMachineType(name: string): string {
    const lower = (name || '').toLowerCase();
    if (lower.includes('rins')) return 'Rinsing';
    if (lower.includes('forming')) return 'Forming';
    if (lower.includes('fill')) return 'Filling';
    if (lower.includes('blstr')) return 'Blister';
    if (lower.includes('capp')) return 'Capping';
    if (lower.includes('labl')) return 'Label';
    if (lower.includes('cart')) return 'Carton';
    if (lower.includes('shrink')) return 'Shrink';
    return 'Machine';
  }

  getFirstDispensingRooms(): any[] {
    const rooms = this.getPageDispensingRooms();
    const splitIndex = Math.ceil(rooms.length / 2);

    return rooms.slice(0, splitIndex);
  }

  getSecondDispensingRooms(): any[] {
    const rooms = this.getPageDispensingRooms();
    const splitIndex = Math.ceil(rooms.length / 2);

    return rooms.slice(splitIndex);
  }

  private getPageDispensingRooms(): any[] {
    return this.dispensingRooms.slice(
      this.dispensingRoomStartIndex,
      this.dispensingRoomEndIndex,
    );
  }

  private rebuildDispensingRooms(): void {
    const rooms = new Map<string, ScaleStatus[]>();

    Object.values(this.scalesByRoomAndName).forEach((scale) => {
      if (!rooms.has(scale.room)) {
        rooms.set(scale.room, []);
      }

      rooms.get(scale.room)?.push(scale);
    });

    this.dispensingRooms = Array.from(rooms.entries())
      .map(([name, scales]) => ({
        name,
        scales: scales.sort((a, b) => a.scaleName.localeCompare(b.scaleName)),
      }))
      .sort((a, b) => this.compareRoomNames(a.name, b.name));

    this.scaleStatusText = this.dispensingRooms.length ? '' : 'No scales found';
  }

  private compareRoomNames(first: string, second: string): number {
    const firstNumber = this.getFirstNumber(first);
    const secondNumber = this.getFirstNumber(second);

    if (firstNumber !== null && secondNumber !== null) {
      return firstNumber - secondNumber;
    }

    return first.localeCompare(second);
  }

  private getFirstNumber(value: string): number | null {
    const match = value.match(/\d+/);
    return match ? Number(match[0]) : null;
  }

  private getScaleKey(scale: ScaleStatus): string {
    return `${scale.room}::${scale.scaleName}`;
  }

  getProductionSectionGroups(): LayoutSection[][] {
    return this.productionSectionGroups;
  }

  private buildProductionSectionGroups(): LayoutSection[][] {
    if (this.customProductionSectionGroups) {
      return this.customProductionSectionGroups;
    }

    if (this.productionSections.length <= 1) {
      return [this.productionSections, []];
    }

    const totalLines = this.productionSections.reduce(
      (total, section) => total + section.machines.length,
      0,
    );
    let leftLines = 0;
    let splitIndex = 1;
    let bestDiff = Number.MAX_SAFE_INTEGER;

    for (let index = 0; index < this.productionSections.length - 1; index++) {
      leftLines += this.productionSections[index].machines.length;

      const rightLines = totalLines - leftLines;
      const diff = Math.abs(leftLines - rightLines);

      if (diff < bestDiff) {
        bestDiff = diff;
        splitIndex = index + 1;
      }
    }

    return [
      this.productionSections.slice(0, splitIndex),
      this.productionSections.slice(splitIndex),
    ];
  }

  getLineName(lineId: number): string {
    for (const section of this.productionSections) {
      const found = section.machines.find(
        (line: LayoutLine) => line.lineId === lineId,
      );
      if (found) {
        return found.name;
      }
    }

    return 'Line';
  }

  private getSectionName(lineId: number): string {
    const section = this.productionSections.find((item) =>
      item.machines.some((line) => line.lineId === lineId),
    );

    return section?.label ?? 'Machine Details';
  }

  private showLineStatusEffect(lineId: number, isRunning: boolean): void {
    this.lineStatusEffects[lineId] = isRunning ? 'to-on' : 'to-off';

    if (this.lineStatusEffectTimers[lineId]) {
      clearTimeout(this.lineStatusEffectTimers[lineId]);
    }

    this.lineStatusEffectTimers[lineId] = setTimeout(() => {
      delete this.lineStatusEffects[lineId];
      delete this.lineStatusEffectTimers[lineId];
      this.cdr.detectChanges();
    }, 2600);
  }

  private trackMachineStatusEffects(
    lineId: number,
    machines: any[],
    previousStats?: LineStats,
  ): void {
    if (!previousStats) {
      return;
    }

    const previousMachinesByName = new Map<string, any>();
    previousStats.machines.forEach((machine) => {
      previousMachinesByName.set(this.getMachineNameKey(machine), machine);
    });

    machines.forEach((machine) => {
      const previousMachine = previousMachinesByName.get(
        this.getMachineNameKey(machine),
      );

      if (!previousMachine) {
        return;
      }

      const wasRunning = this.isMachineRunning(previousMachine);
      const isRunning = this.isMachineRunning(machine);

      if (wasRunning !== isRunning) {
        this.showMachineStatusEffect(lineId, machine, isRunning);
      }
    });
  }

  private showMachineStatusEffect(
    lineId: number,
    machine: any,
    isRunning: boolean,
  ): void {
    const key = this.getMachineEffectKey(lineId, machine);
    this.machineStatusEffects[key] = isRunning ? 'to-on' : 'to-off';

    if (this.machineStatusEffectTimers[key]) {
      clearTimeout(this.machineStatusEffectTimers[key]);
    }

    this.machineStatusEffectTimers[key] = setTimeout(() => {
      delete this.machineStatusEffects[key];
      delete this.machineStatusEffectTimers[key];
      this.cdr.detectChanges();
    }, 2600);
  }

  private getMachineEffectKey(lineId: number, machine: any): string {
    return `${lineId}::${this.getMachineNameKey(machine)}`;
  }

  private getMachineNameKey(machine: any): string {
    return (machine?.machineName || '').trim().toLowerCase();
  }

  private logSignalReceived(data: any[], receivedAtMs: number): void {
    const now = new Date();
    console.log(
      `[SignalR][Fullscreen][Factory ${this.factoryId}][${this.pageLabel}] ReceiveFactorySignals`,
      {
        receivedAt: now.toISOString(),
        localTime: now.toLocaleTimeString(),
        performanceMs: Math.round(receivedAtMs),
        lineCount: Array.isArray(data) ? data.length : 0,
        firstLineId: Array.isArray(data) ? data[0]?.lineId : undefined,
      },
    );
    this.logIma2Speed(data, now);
  }

  private logRenderDebug(data: any[], receivedAtMs: number): void {
    const ima2Line = this.findIma2Line(data);
    const lineId = ima2Line?.signalLine?.lineId;

    requestAnimationFrame(() => {
      const frameAtMs = performance.now();
      const lineButton = lineId
        ? document.querySelector(`[data-line-id="${lineId}"]`)
        : null;

      console.log(
        `[RenderDebug][Fullscreen][Factory ${this.factoryId}][${this.pageLabel}] After detectChanges`,
        {
          elapsedMs: Math.round(frameAtMs - receivedAtMs),
          ima2Found: Boolean(ima2Line),
          lineId,
          lineName: ima2Line?.layoutLine?.name,
          speeds: ima2Line?.speeds,
          maxSpeed: ima2Line?.maxSpeed,
          lineCssClass: lineId ? this.getCssClass(lineId) : undefined,
          domFound: Boolean(lineButton),
          domClasses: lineButton?.getAttribute('class'),
          domText: lineButton?.textContent?.trim().slice(0, 160),
        },
      );
    });
  }

  private logIma2Speed(data: any[], receivedAt: Date): void {
    if (!Array.isArray(data)) {
      return;
    }

    data.forEach((line) => {
      const layoutLine = this.findIma2LayoutLine(line.lineId);

      if (!layoutLine) {
        return;
      }

      const speeds = (line.machines || []).map(
        (machine: any) => machine.latestSignal?.speed ?? 0,
      );

      console.log(
        `[SignalR][Fullscreen][Factory ${this.factoryId}][${this.pageLabel}] IMA 2 Line Speeds`,
        {
          receivedAt: receivedAt.toISOString(),
          localTime: receivedAt.toLocaleTimeString(),
          lineId: line.lineId,
          lineName: layoutLine.name,
          speeds,
          maxSpeed: speeds.length ? Math.max(...speeds) : 0,
          machineNames: (line.machines || []).map(
            (machine: any) => machine.machineName,
          ),
        },
      );
    });
  }

  private findIma2Line(data: any[]): any | null {
    if (!Array.isArray(data)) {
      return null;
    }

    for (const signalLine of data) {
      const layoutLine = this.findIma2LayoutLine(signalLine.lineId);

      if (layoutLine) {
        const speeds = (signalLine.machines || []).map(
          (machine: any) => machine.latestSignal?.speed ?? 0,
        );

        return {
          signalLine,
          layoutLine,
          speeds,
          maxSpeed: speeds.length ? Math.max(...speeds) : 0,
        };
      }
    }

    return null;
  }

  private findIma2LayoutLine(lineId: number): LayoutLine | undefined {
    for (const section of this.productionSections) {
      const found = section.machines.find(
        (line) => line.lineId === lineId && this.isIma2Name(line.name),
      );

      if (found) {
        return found;
      }
    }

    return undefined;
  }

  private isIma2Name(name: string): boolean {
    return (name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === 'ima2';
  }

  private sortMachines(machines: any[]): any[] {
    const order = [
      'rins',
      'forming',
      'fill',
      'blstr',
      'capp',
      'labl',
      'cart',
      'shrink',
    ];

    return [...machines].sort((a: any, b: any) => {
      const aName = (a.machineName || '').toLowerCase();
      const bName = (b.machineName || '').toLowerCase();
      const aIdx = order.findIndex((key) => aName.includes(key));
      const bIdx = order.findIndex((key) => bName.includes(key));

      return (
        (aIdx === -1 ? order.length : aIdx) -
        (bIdx === -1 ? order.length : bIdx)
      );
    });
  }

  formatDateTime(value: string | Date): string {
    if (!value) return '';

    const date = new Date(value);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
}
