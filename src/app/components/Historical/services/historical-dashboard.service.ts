import { EventEmitter, Injectable, NgZone } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import {
  EnergyRefactor,
  GetFillerRefactor,
  Historical,
  JobOrderDetails,
  JobOrderMatairal,
  skus,
  timeline,
  fillers,
} from '../models/model';
import { environment } from 'src/environments/environment';
import * as signalR from '@microsoft/signalr';

@Injectable({
  providedIn: 'root',
})
export class HistoricalDashboardService {
  dashboardTime = new EventEmitter();
  public duration: BehaviorSubject<number>;
  public currentDurationValue: Observable<number>;
  public hubConnection: signalR.HubConnection;
  public fillerData$ = new Subject<fillers>();

  private _factory: number;
  private _line: number;

  part?: number | boolean;
  filterObj: {
    shiftFilterid: number;
    selectedFactory: number;
    selectedLine: number;
    from?: any;
    to?: any;
  };

  constructor(
    private _http: HttpClient,
    private ngZone: NgZone,
  ) {
    this.duration = new BehaviorSubject<number>(
      JSON.parse(localStorage.getItem('duration')!),
    );
    this.currentDurationValue = this.duration.asObservable();
  }

  public get currentDuration(): number {
    return this.duration.value;
  }

  public setcurrentDuration(duration: number) {
    localStorage.setItem('duration', String(duration));
  }

  HistoricalDashobards(
    factoryId: number,
    lineId: number,
    duration: number,
  ): Observable<Historical[]> {
    return this._http.get<Historical[]>(
      environment.url + 'api/Dashboards/HistoricalDashobards',
      {
        params: {
          factoryId: factoryId,
          lineId: lineId,
          duration: duration,
        },
      },
    );
  }

  JobOrderMatairal(jobid: string): Observable<JobOrderMatairal[]> {
    return this._http.get<JobOrderMatairal[]>(
      environment.url + 'api/Dashboards/JobOrderMatairal',
      {
        params: {
          jobid: jobid,
        },
      },
    );
  }

  JobOrderDetails(jobid: string): Observable<JobOrderDetails> {
    return this._http.get<JobOrderDetails>(
      environment.url + 'api/Dashboards/JobOrderDetails',
      {
        params: {
          jobid: jobid,
        },
      },
    );
  }

  public set factory(factory: number) {
    this._factory = factory;
  }

  public set line(line: number) {
    this._line = line;
  }

  public async startConnectionSignalR(filterObj: {
    shiftFilterid: number;
    selectedFactory: number;
    selectedLine: number;
    from?: any;
    to?: any;
  }) {
    if (!filterObj?.selectedFactory || !filterObj?.selectedLine) {
      console.error('selectedFactory or selectedLine undefined');
      return;
    }

    const groupName = `dashboard-factory${filterObj.selectedFactory}-line${filterObj.selectedLine}`;

    if (this.hubConnection) {
      try {
        await this.hubConnection.stop();
      } catch (err) {
        console.error('Error stopping connection:', err);
      }
    }

    this.hubConnection = new signalR.HubConnectionBuilder()
      .withUrl('http://10.1.1.240:80/MES/mainDashboard', {
        skipNegotiation: true,
        transport: signalR.HttpTransportType.WebSockets,
      })
      .configureLogging(signalR.LogLevel.Information)
      .withAutomaticReconnect()
      .build();

    try {
      await this.hubConnection.start();
      console.log('SignalR connection started. ConnID:', this.hubConnection.connectionId);

      await this.hubConnection.invoke(
        'JoinGroup',
        groupName,
        parseInt(filterObj.selectedFactory.toString()),
        parseInt(filterObj.selectedLine.toString()),
      );
      console.log('Joined group:', groupName);

      this.hubConnection.on(groupName, (data) => {
        console.log('%c SIGNALR_RAW_DATA [Group Event]: ', 'background: #000; color: #00ff00; font-size: 14px; font-weight: bold;', data);
        this.ngZone.run(() => {
          const results = data.results || data;
          this.part = results.count ?? results.cumulativeCount ?? results;

          const fillerData: fillers = {
            count: results.count ?? results.cumulativeCount ?? (typeof results === 'number' ? results : 0),
            qreject: results.qreject ?? results.rejectCount ?? 0,
            availability: results.availability ?? 0,
            performance: results.performance ?? 0,
            quality: results.quality ?? 0,
            oee: results.oee ?? 0,
            avgSpeed: results.speed ?? results.avgSpeed ?? 0,
            total: results.total ?? (results.count ?? results.cumulativeCount ?? 0),
            weightedavgspeed: results.weightedavgspeed ?? 0,
            equevilantAVGSpeed: results.equevilantAVGSpeed ?? 0,
          };

          this.fillerData$.next(fillerData);
        });
      });

      this.hubConnection.on('ReceiveDashboardData', (data) => {
        console.log('%c SIGNALR_RAW_DATA [ReceiveDashboardData Event]: ', 'background: #000; color: #00ffff; font-size: 14px; font-weight: bold;', data);
        this.ngZone.run(() => {
          const results = data.results || data;
          const fillerData: fillers = {
            count: results.count ?? results.cumulativeCount ?? (typeof results === 'number' ? results : 0),
            qreject: results.qreject ?? results.rejectCount ?? 0,
            availability: results.availability ?? 0,
            performance: results.performance ?? 0,
            quality: results.quality ?? 0,
            oee: results.oee ?? 0,
            avgSpeed: results.speed ?? results.avgSpeed ?? 0,
            total: results.total ?? (results.count ?? results.cumulativeCount ?? 0),
            weightedavgspeed: results.weightedavgspeed ?? 0,
            equevilantAVGSpeed: results.equevilantAVGSpeed ?? 0,
          };
          this.fillerData$.next(fillerData);
        });
      });
    } catch (err) {
      console.error('Error starting or joining SignalR', err);
    }
  }

  getFillerRefactor(
    factoryId: number,
    lineId: number,
    duration: number,
    from: string = '',
    to: string = '',
  ): Observable<GetFillerRefactor[]> {
    if (from && to) {
      return this._http.get<GetFillerRefactor[]>(
        environment.url + 'api/Dashboards/GetFillerRefactor',
        {
          params: {
            factoryId: factoryId,
            lineId: lineId,
            duration: duration,
            from: from,
            to: to,
          },
        },
      );
    } else {
      return this._http.get<GetFillerRefactor[]>(
        environment.url + 'api/Dashboards/GetFillerRefactor',
        {
          params: {
            factoryId: factoryId,
            lineId: lineId,
            duration: duration,
          },
        },
      );
    }
  }

  EnergyRefactor(
    lineId: number,
    duration: number,
    from: string = '',
    to: string = '',
  ): Observable<EnergyRefactor> {
    if (from && to) {
      return this._http.get<EnergyRefactor>(
        environment.url + 'api/Dashboards/EnergyRefactor',
        {
          params: {
            lineId: lineId,
            duration: duration,
            from: from,
            to: to,
          },
        },
      );
    } else {
      return this._http.get<EnergyRefactor>(
        environment.url + 'api/Dashboards/EnergyRefactor',
        {
          params: {
            lineId: lineId,
            duration: duration,
          },
        },
      );
    }
  }

  TimeLineRefactor(
    lineId: number,
    duration: number,
    from: string = '',
    to: string = '',
  ): Observable<timeline[]> {
    if (from && to) {
      return this._http.get<timeline[]>(
        environment.url + 'api/Dashboards/TimeLineRefactor',
        {
          params: {
            lineId: lineId,
            duration: duration,
            from: from,
            to: to,
          },
        },
      );
    } else {
      return this._http.get<timeline[]>(
        environment.url + 'api/Dashboards/TimeLineRefactor',
        {
          params: {
            lineId: lineId,
            duration: duration,
          },
        },
      );
    }
  }

  GetSkus(
    lineId: number,
    duration: number,
    from: string = '',
    to: string = '',
  ): Observable<skus[]> {
    return this._http.get<skus[]>(environment.url + 'api/Dashboards/GetSkus', {
      params: {
        lineId: lineId,
        duration: duration,
        from: from,
        to: to,
      },
    });
  }

  GetSkusNew(lineId: number): Observable<skus[]> {
    return this._http.get<skus[]>(environment.url + 'api/Dashboards/GetSkusNew', {
      params: { lineId: lineId },
    });
  }


  DeleteJobOrderMaterial(jobid: string, uid: string): Observable<string> {
  return this._http.delete(
    environment.url + 'api/Dashboards/JobOrderMaterial',
    {
      params: { jobid, uid },
      responseType: 'text', 
    },
  );
}
}
