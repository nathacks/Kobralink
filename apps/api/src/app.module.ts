import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AuthModule } from '@thallesp/nestjs-better-auth';
import { ApiKeyModule } from './auth/api-key.service';
import { createAuth } from './auth/auth';
import { SetupController } from './auth/setup.controller';
import { AutomationModule } from './automations/automation.module';
import { BridgeModule } from './bridge/bridge.module';
import { CalendarModule } from './calendar/calendar.module';
import { WriteGuard } from './common/write.guard';
import { loadEnv } from './config/env';
import { CoreModule } from './core/core.module';
import { DetectionModule } from './detection/detection.module';
import { DryScheduleModule } from './dry/dry-schedule.module';
import { FilamentModule } from './filament/filament.module';
import { GcodeModule } from './gcode/gcode.module';
import { HaMqttModule } from './ha/ha-mqtt.module';
import { HomeAssistantModule } from './home-assistant/home-assistant.module';
import { MacroModule } from './macros/macro.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { McpModule } from './mcp/mcp.module';
import { MetricsModule } from './metrics/metrics.module';
import { NotificationModule } from './notifications/notification.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';
import { ScheduledPrintModule } from './schedule/scheduled-print.module';
import { SettingsModule } from './settings/settings.module';
import { ShareModule } from './share/share.module';
import { SlicerModule } from './slicer/slicer.module';
import { SpoolmanModule } from './spoolman/spoolman.module';
import { LocalSpoolModule } from './spools/local-spool.module';
import { StatsModule } from './stats/stats.module';
import { SystemModule } from './system/system.module';
import { TimelapseModule } from './timelapse/timelapse.module';
import { UsersModule } from './users/users.module';

const env = loadEnv();

@Module({
    imports: [
        PrismaModule,
        ApiKeyModule,
        AuthModule.forRoot({ auth: createAuth(), bodyParser: { json: { limit: '5mb' } } }),
        GcodeModule,
        SettingsModule,
        SpoolmanModule,
        NotificationModule,
        LocalSpoolModule,
        TimelapseModule,
        DetectionModule,
        QueueModule,
        MaintenanceModule,
        MacroModule,
        HaMqttModule,
        HomeAssistantModule,
        FilamentModule,
        BridgeModule,
        CoreModule,
        StatsModule,
        DryScheduleModule,
        ScheduledPrintModule,
        AutomationModule,
        McpModule,
        UsersModule,
        SystemModule,
        MetricsModule,
        CalendarModule,
        ShareModule,
        SlicerModule,
        ...(env.webDir
            ? [
                  ServeStaticModule.forRoot({
                      rootPath: env.webDir,
                      exclude: ['/api/{*path}'],
                  }),
              ]
            : []),
    ],
    controllers: [SetupController],
    providers: [{ provide: APP_GUARD, useClass: WriteGuard }],
})
export class AppModule {}
