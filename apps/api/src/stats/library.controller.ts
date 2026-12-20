import { type SetFileTagsInput, setFileTagsSchema } from '@kobralink/shared';
import { Body, Controller, Get, NotFoundException, Param, Patch, Query } from '@nestjs/common';
import { ZodPipe } from '../common/zod.pipe';
import { GcodeService } from '../gcode/gcode.service';
import { StatsService } from './stats.service';

@Controller('api/v1')
export class LibraryController {
    constructor(
        private readonly gcode: GcodeService,
        private readonly stats: StatsService,
    ) {}

    @Get('files')
    files() {
        return this.gcode.list();
    }

    @Patch('files/:fileId')
    async setTags(@Param('fileId') fileId: string, @Body(new ZodPipe(setFileTagsSchema)) body: SetFileTagsInput) {
        const file = await this.gcode.setTags(fileId, body.tags);
        if (!file) throw new NotFoundException();
        return file;
    }

    @Get('history')
    history(@Query('printerId') printerId?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
        return this.stats.history(printerId || undefined, Math.min(Number(limit) || 50, 200), Number(offset) || 0);
    }
}
