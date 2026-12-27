import { loginservice, refreshService } from "./auth.services";
import { Request, Response, NextFunction } from "express";
 

export const loginController = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        const result = await loginservice(req.body);
        res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        next(error);
    }
};

export const refreshController = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        const result = await refreshService(req.body);
        res.status(200).json({
            success: true,
            ...result,
        });
    } catch (error) {
        next(error);
    }
};
