import {
    createSliceJobSchema,
    isModelFilename,
    PLATE_MAX_OBJECTS,
    SLICE_MAX_BYTES,
    slicePlateSchema,
} from '@kobralink/shared';
import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    NotFoundException,
    Param,
    PayloadTooLargeException,
    Post,
    Query,
    UploadedFiles,
    UseInterceptors,
} from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import { Roles } from '@thallesp/nestjs-better-auth';
import { BridgeRegistry } from '../bridge/bridge.registry';
import { m } from '../i18n/locale';
import { SlicerService } from './slicer.service';

type MulterFile = { originalname: string; buffer: Buffer; size: number };

const upload = () =>
    UseInterceptors(AnyFilesInterceptor({ defParamCharset: 'utf8', limits: { files: 1, fileSize: SLICE_MAX_BYTES } }));

function parseOptions(raw: string | undefined): unknown {
    try {
        return JSON.parse(raw ?? '{}');
    } catch {
        throw new BadRequestException('options');
    }
}

@Controller('api/v1/slicer')
export class SlicerController {
    constructor(
        private readonly slicer: SlicerService,
        private readonly bridges: BridgeRegistry,
    ) {}

    @Get('status')
    status() {
        return this.slicer.status();
    }

    @Post('install')
    @Roles(['admin'])
    @HttpCode(202)
    install() {
        this.slicer.install();
        return this.slicer.status();
    }

    @Delete('install')
    @Roles(['admin'])
    @HttpCode(204)
    async uninstall() {
        await this.slicer.uninstall();
    }

    @Get('profiles')
    profiles() {
        return this.slicer.listProfiles();
    }

    @Post('profiles')
    @upload()
    importProfile(@UploadedFiles() files: MulterFile[] | undefined, @Body() body: Record<string, string>) {
        const file = files?.[0];
        if (!file) throw new BadRequestException(m.api_no_file());
        if (!/\.3mf$/i.test(file.originalname)) throw new BadRequestException(m.api_slicer_no_settings());
        return this.slicer.importProfile(file.originalname, file.buffer, body.name);
    }

    @Delete('profiles/:profileId')
    @HttpCode(204)
    async removeProfile(@Param('profileId') id: string) {
        await this.slicer.removeProfile(id);
    }

    @Get('jobs')
    jobs(@Query('printerId') printerId?: string) {
        return this.slicer.listJobs(printerId || undefined);
    }

    @Post('jobs')
    @upload()
    createJob(@UploadedFiles() files: MulterFile[] | undefined, @Body() body: Record<string, string>) {
        const file = files?.[0];
        if (!file) throw new BadRequestException(m.api_no_file());
        if (!isModelFilename(file.originalname)) throw new BadRequestException(m.api_slicer_model_only());
        const parsed = createSliceJobSchema.safeParse(parseOptions(body.options));
        if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
        if (!this.bridges.has(parsed.data.printerId)) throw new NotFoundException();
        return this.slicer.createJob(file.originalname, file.buffer, parsed.data);
    }

    @Post('plate')
    @UseInterceptors(
        AnyFilesInterceptor({
            limits: { files: PLATE_MAX_OBJECTS, fileSize: SLICE_MAX_BYTES, fieldSize: 1024 * 1024 },
        }),
    )
    createPlate(@UploadedFiles() files: MulterFile[] | undefined, @Body() body: Record<string, string>) {
        const parts = files ?? [];
        if (parts.reduce((sum, f) => sum + f.size, 0) > SLICE_MAX_BYTES * 2) throw new PayloadTooLargeException();
        const parsed = slicePlateSchema.safeParse(parseOptions(body.options));
        if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
        if (parts.length !== parsed.data.objects.length) throw new BadRequestException(m.api_slicer_placement());
        if (!this.bridges.has(parsed.data.printerId)) throw new NotFoundException();
        return this.slicer.createPlateJob(
            parts.map((f) => f.buffer),
            parsed.data,
        );
    }

    @Delete('jobs/:jobId')
    @HttpCode(204)
    removeJob(@Param('jobId') id: string) {
        this.slicer.removeJob(id);
    }
}
