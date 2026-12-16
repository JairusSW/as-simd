import { type LogicRecipe } from "./boolean-recipes.js";
export declare const fourColumns: number[];
type Cost = 0 | 1 | 3;
export declare function fourInputRecipe(bits: number, selectCost: Cost): LogicRecipe | undefined;
export {};
