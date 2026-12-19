#pragma once
#include "CoreMinimal.h"
#include "ControllerPlusBlueprintLibrary.h"

// All times are milliseconds. The minimum retains the fastest delivery delay.
struct FControllerPlusInputClock
{
    TArray<double> Arrivals, Offsets;
    double Raw=0, Source=0, Arrival=0, Sequence=0;
    bool bHasSequence=false, bWireSequence=false;
    bool Read(FControllerPlusClockEstimate& Result) const
    {
        if(Offsets.IsEmpty())return false;
        TArray<double> Sorted=Offsets;Sorted.Sort();
        Result.OffsetMs=Sorted[0];Result.JitterMs=Sorted[FMath::CeilToInt((Sorted.Num()-1)*0.9)]-Sorted[0];Result.Samples=Sorted.Num();return true;
    }
    double Sample(double At,double Received,bool bSequenced,double Seq,bool bWire)
    {
        if(bSequenced&&bHasSequence&&bWire==bWireSequence){
            double Difference=Seq-Sequence;
            if(bWire){Difference=FMath::Fmod(Difference+65536.0,65536.0);if(Difference>=32768)Difference=-1;}
            if(Difference<=0)return Received;
        }
        const double NextRaw=FMath::Fmod(At,4294967296.0);double NextSource=At;
        if(!Offsets.IsEmpty()){
            double Delta=NextRaw-Raw;
            if(Delta < -2147483648.0)Delta+=4294967296.0;else if(Delta>2147483648.0)Delta-=4294967296.0;
            NextSource=Source+Delta;
            if(Delta<0||Received<Arrival||FMath::Abs(Received-Arrival-Delta)>1000){Arrivals.Reset();Offsets.Reset();NextSource=At;}
        }
        Raw=NextRaw;Source=NextSource;Arrival=Received;Sequence=Seq;bHasSequence=bSequenced;bWireSequence=bWire;
        while(!Arrivals.IsEmpty()&&Received-Arrivals[0]>10000){Arrivals.RemoveAt(0);Offsets.RemoveAt(0);}
        Arrivals.Add(Received);Offsets.Add(Received-Source);
        if(Offsets.Num()>128){Arrivals.RemoveAt(0);Offsets.RemoveAt(0);}
        FControllerPlusClockEstimate Estimate;Read(Estimate);return FMath::Min(Received,Source+Estimate.OffsetMs);
    }
};
