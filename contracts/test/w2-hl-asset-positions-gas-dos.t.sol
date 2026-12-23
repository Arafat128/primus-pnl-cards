// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PnLReceiptRegistry} from "../src/PnLReceiptRegistry.sol";
import {
    IPrimusZKTLS,
    Attestation,
    AttNetworkRequest,
    AttNetworkResponseResolve,
    Attestor
} from "../src/interfaces/IPrimusZKTLS.sol";

contract MockVerifierW2Gas is IPrimusZKTLS {
    function verifyAttestation(Attestation calldata) external pure override {}
}

/// @notice Regression tests for W2-01: Hyperliquid assetPositions gas exhaustion & strict single-pass parsing.
contract W2HlAssetPositionsGasDosTest is Test {
    PnLReceiptRegistry internal registry;
    address internal constant TRADER = 0x000000000000000000000000000000000000bEEF;
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        registry = new PnLReceiptRegistry(address(new MockVerifierW2Gas()));
    }

    function _hlResolves() internal pure returns (AttNetworkResponseResolve[] memory resolves) {
        resolves = new AttNetworkResponseResolve[](5);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("totalNtlPos", "json", "$.marginSummary.totalNtlPos");
        resolves[2] = AttNetworkResponseResolve("withdrawable", "json", "$.withdrawable");
        resolves[3] = AttNetworkResponseResolve("totalMarginUsed", "json", "$.marginSummary.totalMarginUsed");
        resolves[4] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");
    }

    function _baseAtt(string memory data) internal pure returns (Attestation memory) {
        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"deadbeef";

        return Attestation({
            recipient: TRADER,
            request: AttNetworkRequest({
                url: "https://api.hyperliquid.xyz/info",
                header: "",
                method: "POST",
                body: '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef"}'
            }),
            reponseResolve: _hlResolves(),
            data: data,
            attConditions: "",
            timestamp: NOW_TS * 1000,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function _realisticPositionsData(uint256 count) internal pure returns (string memory) {
        bytes memory pos = bytes(
            '{"type":"oneWay","position":{"coin":"ETH","cumFunding":{"allTime":"-12.34","sinceChange":"-0.56","sinceOpen":"-1.23"},"entryPx":"3200.5","leverage":{"rawUsd":"-1000.0","type":"cross","value":20},"liquidationPx":null,"marginUsed":"160.025","maxLeverage":50,"positionValue":"3200.5","returnOnEquity":"0.15","szi":"1.0","unrealizedPnl":"12.500000"}}'
        );
        bytes memory arr = "[";
        for (uint256 i = 0; i < count; i++) {
            if (i > 0) arr = bytes.concat(arr, ",");
            arr = bytes.concat(arr, pos);
        }
        arr = bytes.concat(arr, "]");
        return string(
            bytes.concat(
                '{"accountValue":"13109.482328","totalNtlPos":"100.02765","withdrawable":"13104.514502","totalMarginUsed":"4.967826","assetPositions":',
                arr,
                "}"
            )
        );
    }

    function testTwentyRealisticPositionsFitWithinGasBudget() public {
        Attestation memory att = _baseAtt(_realisticPositionsData(20));

        uint256 g0 = gasleft();
        uint256 id = registry.anchorReceipt(att);
        uint256 gasUsed = g0 - gasleft();

        PnLReceiptRegistry.PnLReceipt memory r = registry.getReceipt(id);
        assertEq(r.pnlUsd, "250");
        assertEq(r.accountValueUsd, "13109.482328");
        // Unmodified 1ced1ad burns ~38.76M gas for 20 realistic positions (>30M tx gas cap).
        assertLt(gasUsed, 10_000_000, "20 realistic Hyperliquid positions must fit well under 10M gas");
    }

    function testStringEncodedAssetPositionsStillParsesCorrectly() public {
        string memory data =
            '{"accountValue":"5000.00","totalNtlPos":"1000","withdrawable":"4000","totalMarginUsed":"200","assetPositions":"[{\\\"type\\\":\\\"oneWay\\\",\\\"position\\\":{\\\"coin\\\":\\\"BTC\\\",\\\"unrealizedPnl\\\":\\\"10000.1\\\"}},{\\\"type\\\":\\\"oneWay\\\",\\\"position\\\":{\\\"coin\\\":\\\"ETH\\\",\\\"unrealizedPnl\\\":\\\"0.2\\\"}}]"}';
        uint256 id = registry.anchorReceipt(_baseAtt(data));
        assertEq(registry.getReceipt(id).pnlUsd, "10000.3");
    }
}
