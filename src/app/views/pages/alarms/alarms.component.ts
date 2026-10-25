import { Component, OnInit } from '@angular/core';
import { finalize } from 'rxjs/operators';
import { AppService } from 'src/app/core/services/app-Service.service';
import { Lines } from 'src/app/core/models/lines';
import { MachineService } from 'src/app/components/settings/services/machine.service';
import { Machine } from 'src/app/components/settings/models/model';
import { factory } from 'src/app/core/models/filter';
import { ReportsService } from 'src/app/components/reports/services/reports.service';
import { Transformars } from 'src/app/components/reports/model/model';
import {
  AlarmsService,
  StoppageAlarm,
  StoppageAlarmFilters,
  VoltageAlarm,
  VoltageAlarmFilters,
} from './alarms.service';

@Component({
  selector: 'app-alarms',
  templateUrl: './alarms.component.html',
  styleUrls: ['./alarms.component.scss']
})
export class AlarmsComponent implements OnInit {
  activeTab: 'stoppage' | 'voltage' = 'stoppage';
  lines: Lines[] = [];
  machines: Machine[] = [];
  stoppageAlarms: StoppageAlarm[] = [];
  selectedAlarm: StoppageAlarm | null = null;
  isLoading = false;
  isMachinesLoading = false;
  isAcknowledgingId: number | null = null;
  errorMessage = '';

  filters: StoppageAlarmFilters = {
    lineId: 68,
    machineId: null,
    isActive: true,
    isAcknowledged: false,
    from: null,
    to: null,
  };

  factories: factory[] = [];
  transformers: Transformars[] = [];
  voltageAlarms: VoltageAlarm[] = [];
  selectedVoltageAlarm: VoltageAlarm | null = null;
  isVoltageLoading = false;
  isTransformersLoading = false;
  isAcknowledgingVoltageId: number | null = null;
  voltageErrorMessage = '';
  voltageLoaded = false;

  phases = [
    { value: 1, name: 'V1' },
    { value: 2, name: 'V2' },
    { value: 3, name: 'V3' },
  ];

  voltageFilters: VoltageAlarmFilters = this.defaultVoltageFilters();

  get activeCount(): number {
    return this.stoppageAlarms.filter((alarm) => alarm.isActive).length;
  }

  get notAcknowledgedCount(): number {
    return this.stoppageAlarms.filter((alarm) => !alarm.isAcknowledged).length;
  }

  get voltageActiveCount(): number {
    return this.voltageAlarms.filter((alarm) => alarm.isActive).length;
  }

  get voltageNotAcknowledgedCount(): number {
    return this.voltageAlarms.filter((alarm) => !alarm.isAcknowledged).length;
  }

  constructor(
    private alarmsService: AlarmsService,
    private appService: AppService,
    private machineService: MachineService,
    private reportsService: ReportsService
  ) { }

  ngOnInit(): void {
    this.loadLines();
    this.loadMachines();
    this.loadStoppageAlarms();
  }

  setTab(tab: 'stoppage' | 'voltage'): void {
    this.activeTab = tab;
    if (tab === 'voltage' && !this.voltageLoaded) {
      this.voltageLoaded = true;
      this.loadFactories();
      this.loadVoltageAlarms();
    }
  }

  refresh(): void {
    if (this.activeTab === 'voltage') {
      this.loadVoltageAlarms();
    } else {
      this.loadStoppageAlarms();
    }
  }

  loadLines(): void {
    this.appService.getAllLines().subscribe({
      next: (lines) => {
        this.lines = lines || [];
      },
      error: () => {
        this.lines = [];
      },
    });
  }

  loadMachines(): void {
    this.machines = [];
    this.filters.machineId = null;

    if (!this.filters.lineId) {
      return;
    }

    this.isMachinesLoading = true;
    this.machineService.GetLineMachines(this.filters.lineId)
      .pipe(finalize(() => this.isMachinesLoading = false))
      .subscribe({
        next: (machines) => {
          this.machines = machines || [];
        },
        error: () => {
          this.machines = [];
        },
      });
  }

  loadStoppageAlarms(): void {
    this.errorMessage = '';
    this.selectedAlarm = null;
    this.isLoading = true;

    this.alarmsService.getStoppageAlarms(this.filters)
      .pipe(finalize(() => this.isLoading = false))
      .subscribe({
        next: (alarms) => {
          this.stoppageAlarms = alarms || [];
        },
        error: () => {
          this.stoppageAlarms = [];
          this.errorMessage = 'Failed to load stoppage alarms.';
        },
      });
  }

  onLineChange(): void {
    this.loadMachines();
    this.loadStoppageAlarms();
  }

  resetFilters(): void {
    this.filters = {
      lineId: 68,
      machineId: null,
      isActive: true,
      isAcknowledged: false,
      from: null,
      to: null,
    };
    this.loadMachines();
    this.loadStoppageAlarms();
  }

  viewAlarm(alarm: StoppageAlarm): void {
    this.alarmsService.getStoppageAlarmById(alarm.id).subscribe({
      next: (data) => {
        this.selectedAlarm = data;
      },
      error: () => {
        this.selectedAlarm = alarm;
      },
    });
  }

  acknowledge(alarm: StoppageAlarm): void {
    if (alarm.isAcknowledged || this.isAcknowledgingId) {
      return;
    }

    this.isAcknowledgingId = alarm.id;
    this.alarmsService.acknowledgeStoppageAlarm(alarm.id)
      .pipe(finalize(() => this.isAcknowledgingId = null))
      .subscribe({
        next: (updatedAlarm) => {
          this.stoppageAlarms = this.stoppageAlarms.map((item) =>
            item.id === updatedAlarm.id ? updatedAlarm : item
          );
          if (this.selectedAlarm?.id === updatedAlarm.id) {
            this.selectedAlarm = updatedAlarm;
          }
        },
        error: () => {
          this.errorMessage = 'Failed to acknowledge alarm.';
        },
      });
  }

  defaultVoltageFilters(): VoltageAlarmFilters {
    return {
      factoryId: null,
      transformerId: null,
      phase: null,
      isAcknowledged: false,
      from: null,
      to: null,
    };
  }

  loadFactories(): void {
    this.appService.GetAllFactories().subscribe({
      next: (factories) => {
        this.factories = factories || [];
      },
      error: () => {
        this.factories = [];
      },
    });
  }

  loadTransformers(): void {
    this.transformers = [];
    this.voltageFilters.transformerId = null;

    if (!this.voltageFilters.factoryId) {
      return;
    }

    this.isTransformersLoading = true;
    this.reportsService.GetAllTransformars(this.voltageFilters.factoryId)
      .pipe(finalize(() => this.isTransformersLoading = false))
      .subscribe({
        next: (transformers) => {
          this.transformers = transformers || [];
        },
        error: () => {
          this.transformers = [];
        },
      });
  }

  loadVoltageAlarms(): void {
    this.voltageErrorMessage = '';
    this.selectedVoltageAlarm = null;
    this.isVoltageLoading = true;

    this.alarmsService.getVoltageAlarms(this.voltageFilters)
      .pipe(finalize(() => this.isVoltageLoading = false))
      .subscribe({
        next: (alarms) => {
          this.voltageAlarms = alarms || [];
        },
        error: () => {
          this.voltageAlarms = [];
          this.voltageErrorMessage = 'Failed to load voltage alarms.';
        },
      });
  }

  onFactoryChange(): void {
    this.loadTransformers();
    this.loadVoltageAlarms();
  }

  resetVoltageFilters(): void {
    this.voltageFilters = this.defaultVoltageFilters();
    this.transformers = [];
    this.loadVoltageAlarms();
  }

  viewVoltageAlarm(alarm: VoltageAlarm): void {
    this.alarmsService.getVoltageAlarmById(alarm.id).subscribe({
      next: (data) => {
        this.selectedVoltageAlarm = data;
      },
      error: () => {
        this.selectedVoltageAlarm = alarm;
      },
    });
  }

  acknowledgeVoltage(alarm: VoltageAlarm): void {
    if (alarm.isAcknowledged || this.isAcknowledgingVoltageId) {
      return;
    }

    this.isAcknowledgingVoltageId = alarm.id;
    this.alarmsService.acknowledgeVoltageAlarm(alarm.id)
      .pipe(finalize(() => this.isAcknowledgingVoltageId = null))
      .subscribe({
        next: (updatedAlarm) => {
          if (updatedAlarm?.id) {
            this.replaceVoltageAlarm(updatedAlarm);
            return;
          }
          this.alarmsService.getVoltageAlarmById(alarm.id).subscribe({
            next: (data) => this.replaceVoltageAlarm(data),
          });
        },
        error: (err) => {
          this.voltageErrorMessage = err?.error?.message || 'Failed to acknowledge alarm.';
        },
      });
  }

  private replaceVoltageAlarm(updatedAlarm: VoltageAlarm): void {
    this.voltageAlarms = this.voltageAlarms.map((item) =>
      item.id === updatedAlarm.id ? updatedAlarm : item
    );
    if (this.selectedVoltageAlarm?.id === updatedAlarm.id) {
      this.selectedVoltageAlarm = updatedAlarm;
    }
  }

  formatDuration(minutes: number | null | undefined): string {
    if (minutes === null || minutes === undefined) {
      return '-';
    }

    const totalMinutes = Math.round(minutes);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;

    if (days > 0) {
      return `${days}d ${hours}h ${mins}m`;
    }
    if (hours > 0) {
      return `${hours}h ${mins}m`;
    }
    return `${mins}m`;
  }
}
