import { Observable } from 'rxjs';
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from 'src/environments/environment';
import * as signalR from '@microsoft/signalr';


export interface DominantMachine {
  machineName: string;
  lineId: number;
  isDominant: boolean;
  faunctionality: string;
}
export interface ActivatedLineSku {
  lineId: number;
  skuName: string;
  jobOrderId: string;
  batchId: string;
  activationDate: string;
  finishingDate: string | null;
  count: number | null;
  machineId: number;
  machineName: string;
}
@Injectable({
  providedIn: 'root',
})
export class LayoutService {
  public hubConnection!: signalR.HubConnection;
  public scaleHubConnection!: signalR.HubConnection;
  constructor(private http: HttpClient) {}

  /**
   * Opens the machines hub for one factory. The backend reads `factoryId`
   * from the URL, joins the factory group and pushes the first snapshot on
   * `ReceiveFactorySignals` (also after every reconnect), so the handler is
   * registered before `start()` and no JoinFactoryGroup invoke is needed.
   */
  public startConnection(
    factoryId: number,
    onMachines: (data: any) => void,
  ): Promise<void> {
    this.hubConnection = new signalR.HubConnectionBuilder()
      .withUrl(`http://10.1.1.240/Eipico/signalsHub?factoryId=${factoryId}`, {
        skipNegotiation: false,
        transport: signalR.HttpTransportType.WebSockets,
      })
      .configureLogging(signalR.LogLevel.Information)
      .withAutomaticReconnect()
      .build();

    this.hubConnection.on('ReceiveFactorySignals', onMachines);
    this.hubConnection.onreconnecting(() =>
      console.log('Machine SignalR reconnecting...'),
    );
    this.hubConnection.onreconnected(() =>
      console.log('Machine SignalR reconnected'),
    );
    this.hubConnection.onclose((error) =>
      console.error('Machine SignalR closed', error),
    );

    return this.hubConnection
      .start()
      .then(() => {
        console.log('SignalR connection started');
      })
      .catch((err) => {
        console.error('Error while starting connection: ', err);
        throw err;
      });
  }

  public startScaleStatusConnection(factoryId: number): Promise<void> {
    this.scaleHubConnection = new signalR.HubConnectionBuilder()
      .withUrl(`http://10.1.1.240/MES/hubs/scaleStatus?factoryId=${factoryId}`)
      .withAutomaticReconnect()
      .configureLogging(signalR.LogLevel.Information)
      .build();

    return this.scaleHubConnection
      .start()
      .then(() => {
        console.log('Scale status SignalR connection started');
      })
      .catch((err) => {
        console.error('Error while starting scale status SignalR connection: ', err);
        throw err;
      });
  }

  public onInitialScales(callback: (data: any[]) => void): void {
    this.scaleHubConnection.on('InitialScales', (data: any[]) => {
      callback(data);
    });
  }

  public onScaleUpdate(callback: (data: any) => void): void {
    this.scaleHubConnection.on('ReceiveScaleUpdate', (data: any) => {
      callback(data);
    });
  }

  public stopConnection() {
    if (this.hubConnection) {
      this.hubConnection
        .stop()
        .then(() => console.log(' SignalR connection stopped'))
        .catch((err) =>
          console.log(' Error while stopping SignalR connection: ', err),
        );
    }
  }

  public stopScaleStatusConnection() {
    if (this.scaleHubConnection) {
      this.scaleHubConnection
        .stop()
        .then(() => console.log('Scale status SignalR connection stopped'))
        .catch((err) =>
          console.log('Error while stopping scale status SignalR connection: ', err),
        );
    }
  }

  public getDominantMachines(): Observable<DominantMachine[]> {
    return this.http.get<DominantMachine[]>(
      environment.url + 'api/Machines/dominant',
    );
  }
  public getAllLinesActivatedSkus(factoryId: number): Observable<ActivatedLineSku[]> {
    return this.http.get<ActivatedLineSku[]>(
      environment.url + 'api/Dashboards/GetAllLinesActivatedSkus',
      { params: { factoryId: factoryId } },
    );
  }
  public getLineHistoricalSummary(factoryId: number, lineId: number): Observable<any[]> {
    return this.http.get<any[]>(
      environment.url + 'api/Dashboards/GetFillerRefactor',
      { params: { factoryId: factoryId, lineId: lineId, duration: 0 } },
    );
  }
  public getLineEnergySummary(lineId: number): Observable<any> {
    return this.http.get<any>(
      environment.url + 'api/Dashboards/EnergyRefactor',
      { params: { lineId: lineId, duration: 0 } },
    );
  }}
